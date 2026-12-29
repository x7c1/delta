//! In-memory [`GhCli`] fake for the PR-tab and repository-clone use-case tests.

use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};

use async_trait::async_trait;
use tokio::sync::Semaphore;

use crate::error::{Error, Result};
use crate::github_repository::GithubRepository;
use crate::github_repository_page::GithubRepositoryPage;
use crate::ports::{CloneProgress, GhCli};
use crate::pull_request::PullRequest;
use crate::pull_request_lens::PullRequestLens;
use crate::repository_ref::RepositoryRef;

/// File the fake writes into every clone it produces, so a test can tell the
/// directory that ended up at the destination apart from a stale one.
pub(crate) const CLONE_MARKER: &str = "cloned-by-fake-gh";

/// One recorded [`GhCli::clone_repo`] call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CloneCall {
    pub(crate) owner: String,
    pub(crate) name: String,
    /// Where the use case asked this clone to land. Always the temporary
    /// sibling directory, never the final destination — asserting that is how a
    /// test pins the "the destination is never half-cloned" rule.
    pub(crate) destination: String,
}

/// Scripts gh-availability, the per-lens search results, and the clone command.
///
/// `authenticated` flips the `gh auth status` answer; `reviewer_prs` /
/// `author_prs` carry the canned PR search result the matching lens
/// returns. Tests build it directly and pass it to
/// [`crate::Interactor::with_gh_cli`].
///
/// The clone side stands in for the `gh repo clone` subprocess: it records every
/// invocation, can be made to block (so a test can hold a job in flight and
/// observe what a second request does), and can be made to fail.
#[derive(Default)]
pub(crate) struct FakeGhCli {
    pub(crate) authenticated: bool,
    pub(crate) reviewer_prs: Mutex<Vec<PullRequest>>,
    pub(crate) author_prs: Mutex<Vec<PullRequest>>,
    /// How many times `search_prs` has been called, summed across lenses.
    /// Tests use this to assert the use case's memoisation actually
    /// suppresses repeat shell-outs.
    pub(crate) search_calls: AtomicUsize,
    /// What `recent_repositories` and `search_repositories` answer.
    github_page: Mutex<GithubRepositoryPage>,
    /// Every text `search_repositories` was asked for, in call order.
    searched: Mutex<Vec<String>>,
    /// The repositories `lookup_repository` knows; any other is not found.
    findable: Mutex<Vec<GithubRepository>>,
    /// Every `clone_repo` invocation, in call order.
    clone_calls: Mutex<Vec<CloneCall>>,
    /// When set, `clone_repo` parks here before doing anything, so a test can
    /// keep a job in flight for as long as it needs. Opened by
    /// [`Self::release_clone`].
    ///
    /// A permit-less semaphore rather than a `Notify`, because the open state
    /// has to be *sticky*: closing it releases everyone parked AND everyone who
    /// arrives afterwards, so releasing before a job has reached the gate cannot
    /// strand it behind a signal it missed.
    clone_gate: Option<Arc<Semaphore>>,
    /// When set, `clone_repo` fails with this message instead of writing
    /// anything — the "gh could not clone that" path.
    clone_error: Mutex<Option<String>>,
    /// What `default_branch` answers. `None` (the default) answers `main`;
    /// `Some(Ok(None))` is a repository with no commit; `Some(Err(_))` is a
    /// `gh` that could not answer.
    default_branch: Mutex<Option<std::result::Result<Option<String>, String>>>,
    /// How many `clone_repo` futures were dropped before they finished — the
    /// clone being stopped, as the real gateway ends its `gh` process then.
    clones_stopped: Arc<AtomicUsize>,
}

/// Counts a clone as stopped when its future is dropped before it finished.
struct StopWatch {
    stopped: Arc<AtomicUsize>,
    finished: bool,
}

impl Drop for StopWatch {
    fn drop(&mut self) {
        if !self.finished {
            self.stopped.fetch_add(1, Ordering::SeqCst);
        }
    }
}

impl FakeGhCli {
    /// Build an authenticated fake whose reviewer and author lenses both
    /// answer with the supplied vectors verbatim.
    pub(crate) fn authenticated(
        reviewer_prs: Vec<PullRequest>,
        author_prs: Vec<PullRequest>,
    ) -> Self {
        Self {
            authenticated: true,
            reviewer_prs: Mutex::new(reviewer_prs),
            author_prs: Mutex::new(author_prs),
            ..Default::default()
        }
    }

    /// Build a fake that reports gh as unavailable (binary missing /
    /// `gh auth status` failed). The lenses should never be queried.
    pub(crate) fn unauthenticated() -> Self {
        Self {
            authenticated: false,
            ..Default::default()
        }
    }

    /// Build an authenticated fake with no canned PR rows — for the clone tests,
    /// which never touch a lens.
    pub(crate) fn cloning() -> Self {
        Self {
            authenticated: true,
            ..Default::default()
        }
    }

    /// Make every clone fail with `message` rather than writing anything.
    pub(crate) fn failing_clone(message: &str) -> Self {
        let fake = Self::cloning();
        *fake.clone_error.lock().unwrap() = Some(message.to_owned());
        fake
    }

    /// Hold every clone at the door until [`Self::release_clone`] is called, so
    /// a test can observe the system while a job is genuinely in flight.
    pub(crate) fn blocking_clone() -> Self {
        Self {
            clone_gate: Some(Arc::new(Semaphore::new(0))),
            ..Self::cloning()
        }
    }

    /// Let every parked (and every later) clone through.
    pub(crate) fn release_clone(&self) {
        if let Some(gate) = &self.clone_gate {
            gate.close();
        }
    }

    /// Script what `default_branch` answers (see the field).
    pub(crate) fn with_default_branch(
        self,
        answer: std::result::Result<Option<String>, String>,
    ) -> Self {
        *self.default_branch.lock().unwrap() = Some(answer);
        self
    }

    /// Script what the recent repositories and every search answer.
    pub(crate) fn with_github_page(self, page: GithubRepositoryPage) -> Self {
        *self.github_page.lock().unwrap() = page;
        self
    }

    /// Script the repositories a lookup finds (matched whatever their case).
    pub(crate) fn with_findable(self, repositories: Vec<GithubRepository>) -> Self {
        *self.findable.lock().unwrap() = repositories;
        self
    }

    /// Every text a search was asked for, in call order.
    pub(crate) fn searched(&self) -> Vec<String> {
        self.searched.lock().unwrap().clone()
    }

    /// Let every later clone succeed.
    pub(crate) fn succeed_clones(&self) {
        *self.clone_error.lock().unwrap() = None;
    }

    /// How many clones were stopped before they finished.
    pub(crate) fn clones_stopped(&self) -> usize {
        self.clones_stopped.load(Ordering::SeqCst)
    }

    pub(crate) fn search_calls(&self) -> usize {
        self.search_calls.load(Ordering::SeqCst)
    }

    /// Every recorded clone invocation, in call order.
    pub(crate) fn clone_calls(&self) -> Vec<CloneCall> {
        self.clone_calls.lock().unwrap().clone()
    }
}

#[async_trait]
impl GhCli for FakeGhCli {
    async fn is_authenticated(&self) -> bool {
        self.authenticated
    }

    async fn search_prs(&self, lens: PullRequestLens) -> Result<Vec<PullRequest>> {
        self.search_calls.fetch_add(1, Ordering::SeqCst);
        let store = match lens {
            PullRequestLens::Reviewer => &self.reviewer_prs,
            PullRequestLens::Author => &self.author_prs,
        };
        Ok(store.lock().unwrap().clone())
    }

    async fn recent_repositories(&self) -> Result<GithubRepositoryPage> {
        Ok(self.github_page.lock().unwrap().clone())
    }

    async fn search_repositories(&self, text: &str) -> Result<GithubRepositoryPage> {
        self.searched.lock().unwrap().push(text.to_owned());
        Ok(self.github_page.lock().unwrap().clone())
    }

    async fn lookup_repository(
        &self,
        repository: &RepositoryRef,
    ) -> Result<Option<GithubRepository>> {
        Ok(self
            .findable
            .lock()
            .unwrap()
            .iter()
            .find(|found| found.slug().eq_ignore_ascii_case(&repository.slug()))
            .cloned())
    }

    async fn default_branch(&self, _owner: &str, _name: &str) -> Result<Option<String>> {
        match self.default_branch.lock().unwrap().clone() {
            None => Ok(Some("main".to_owned())),
            Some(Ok(branch)) => Ok(branch),
            Some(Err(message)) => Err(Error::Gh(message)),
        }
    }

    async fn clone_repo(
        &self,
        owner: &str,
        name: &str,
        destination: &str,
        progress: &(dyn Fn(CloneProgress) + Send + Sync),
    ) -> Result<()> {
        // Recorded before parking, so a test can see that the call arrived even
        // while the job is still held at the gate.
        self.clone_calls.lock().unwrap().push(CloneCall {
            owner: owner.to_owned(),
            name: name.to_owned(),
            destination: destination.to_owned(),
        });
        let mut watch = StopWatch {
            stopped: Arc::clone(&self.clones_stopped),
            finished: false,
        };
        progress(CloneProgress {
            phase: "Receiving objects".to_owned(),
            percent: Some(50),
        });

        if let Some(gate) = &self.clone_gate {
            // A real clone writes into its directory as it goes, so a held one
            // leaves a partly-written directory behind if it is stopped.
            tokio::fs::create_dir_all(destination)
                .await
                .map_err(|err| Error::Gh(err.to_string()))?;
            // The only way this resolves is the gate being closed by
            // `release_clone`, which is exactly the signal we are waiting for.
            let _ = gate.acquire().await;
        }
        watch.finished = true;

        if let Some(message) = self.clone_error.lock().unwrap().clone() {
            return Err(Error::Gh(message));
        }

        // Stand in for what a real `gh repo clone` leaves behind: a directory at
        // `destination` with content in it.
        tokio::fs::create_dir_all(destination)
            .await
            .map_err(|err| Error::Gh(err.to_string()))?;
        tokio::fs::write(format!("{destination}/{CLONE_MARKER}"), b"cloned\n")
            .await
            .map_err(|err| Error::Gh(err.to_string()))?;
        Ok(())
    }
}
