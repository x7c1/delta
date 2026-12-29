//! Shared setup for the tests of a session started from `owner/repo`.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use delta_model::{SessionId, SessionStatus};

use crate::interactor::testing::*;
use crate::ports::{AsyncEventReceiver, GhCli, SessionEvent, WorktreeStartPoint};
use crate::{AgentProvider, RepositoryRef, SendTarget, WorktreeSpec};

/// How long a test waits for a clone job or a launch before declaring the
/// behaviour broken. Only ever elapses on failure.
const WAIT: Duration = Duration::from_secs(5);

/// A test interactor wired for starting sessions from `x7c1/delta`: a Delta
/// home in a temporary directory, the `gh` fake, the async event seam, and a
/// git fake that knows Delta's clone of the repository as a repository whose
/// default branch is `main`.
pub(super) struct RepositoryStart {
    pub(super) ix: TestInteractor,
    pub(super) gh: Arc<FakeGhCli>,
    pub(super) events: AsyncEventReceiver,
    pub(super) home: tempfile::TempDir,
}

impl RepositoryStart {
    pub(super) fn new(gh: FakeGhCli) -> Self {
        Self::with_git(gh, |git, _| git)
    }

    /// As [`Self::new`], with the git fake further scripted by `script`,
    /// which is handed the canonical path of the clone too.
    pub(super) fn with_git(
        gh: FakeGhCli,
        script: impl FnOnce(FakeGitWorktree, &str) -> FakeGitWorktree,
    ) -> Self {
        let home = tempfile::tempdir().unwrap();
        let clone = clone_path(home.path());
        let canonical = FakeWorkspace::canonical(&clone);
        let git = FakeGitWorktree::default()
            .with_repo(&canonical, &canonical)
            .with_origin_url(&canonical, "https://github.com/x7c1/delta.git")
            .with_default_branch("main");
        let git = script(git, &canonical);
        let gh = Arc::new(gh);
        let (sink, events) = crate::ports::AsyncEventSink::channel();
        let ix = interactor_with_git(git)
            .with_gh_cli(Arc::clone(&gh) as Arc<dyn GhCli>)
            .with_event_sink(sink)
            .with_delta_home(home.path().to_str().unwrap());
        // The fake workspace stands in for the directory resolution the launch
        // runs once the clone is there, and for the resolution of Delta's
        // `repos/` that tells a clone of Delta's apart.
        ix.workspace_fake().existing_dirs.lock().unwrap().extend([
            clone,
            home.path().join("repos").to_str().unwrap().to_owned(),
        ]);
        Self {
            ix,
            gh,
            events,
            home,
        }
    }

    /// As built, with a Codex adapter factory registered, so a Codex session
    /// can start (Codex does not run Claude Code, so Claude Code's trust does
    /// not apply to it).
    pub(super) fn with_codex(mut self) -> Self {
        self.ix = self
            .ix
            .with_adapter_factory(FakeAgentFactory::new("thr_1", None));
        self
    }

    /// `<home>/repos/x7c1/delta`: where Delta's clone of the repository goes.
    pub(super) fn clone_path(&self) -> String {
        clone_path(self.home.path())
    }

    /// The temporary directory the clone is assembled in.
    pub(super) fn temp_path(&self) -> std::path::PathBuf {
        self.home.path().join("repos/x7c1/.delta-clone-tmp-delta")
    }

    /// Put a finished clone of the repository in Delta's home.
    pub(super) fn make_clone(&self) {
        std::fs::create_dir_all(Path::new(&self.clone_path()).join(".git")).unwrap();
    }

    /// Start a session from `x7c1/delta` with `text` as its first send,
    /// returning the session's id.
    pub(super) async fn start(&self, text: &str) -> SessionId {
        let (send, events) = self
            .ix
            .enqueue_send(from_repository(), text, None)
            .await
            .expect("a session started from a repository is accepted");
        assert!(events.is_empty(), "{events:?}");
        send.session_id
    }

    pub(super) async fn status(&self, id: &SessionId) -> SessionStatus {
        self.ix
            .store()
            .session(id)
            .await
            .unwrap()
            .expect("the session row exists")
            .status
    }

    /// Start a session from `x7c1/delta` in a worktree from `start_point`,
    /// confirming trust in the repository or not.
    pub(super) async fn start_from(
        &self,
        start_point: WorktreeStartPoint,
        trust_confirmed: bool,
    ) -> crate::Result<SessionId> {
        let mut target = from_repository();
        if let SendTarget::NewSessionFromRepository {
            worktree,
            trust_confirmed: confirmed,
            ..
        } = &mut target
        {
            *worktree = WorktreeSpec::new(start_point);
            *confirmed = trust_confirmed;
        }
        let (send, _) = self.ix.enqueue_send(target, "hello", None).await?;
        Ok(send.session_id)
    }

    /// Wait for the next event on the seam that `pick` accepts.
    pub(super) async fn next_event<R>(
        &mut self,
        mut pick: impl FnMut(&SessionEvent) -> Option<R>,
    ) -> R {
        loop {
            let event = tokio::time::timeout(WAIT, self.events.recv())
                .await
                .expect("the awaited event arrives")
                .expect("the event seam stays open");
            if let Some(found) = pick(&event) {
                return found;
            }
        }
    }

    /// Wait for the next `spawn_failed` on the seam, skipping progress.
    pub(super) async fn next_spawn_failed(&mut self) -> SessionEvent {
        loop {
            let event = tokio::time::timeout(WAIT, self.events.recv())
                .await
                .expect("a spawn_failed arrives")
                .expect("the event seam stays open");
            if matches!(event, SessionEvent::SpawnFailed { .. }) {
                return event;
            }
        }
    }

    /// Wait until the session's launch has started and its pane is pending.
    pub(super) async fn wait_until_pending(&self, id: &SessionId) {
        let deadline = std::time::Instant::now() + WAIT;
        while !self.ix.pending_session_ids().await.contains(id) {
            assert!(
                std::time::Instant::now() < deadline,
                "timed out waiting for the session to launch"
            );
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    }
}

/// `<home>/repos/x7c1/delta`.
fn clone_path(home: &Path) -> String {
    home.join("repos/x7c1/delta").to_str().unwrap().to_owned()
}

/// A new-session target naming `x7c1/delta`, in a worktree off its `HEAD`.
pub(super) fn from_repository() -> SendTarget {
    SendTarget::NewSessionFromRepository {
        repository: RepositoryRef {
            owner: "x7c1".to_owned(),
            name: "delta".to_owned(),
        },
        launch_option_ids: Vec::new(),
        worktree: WorktreeSpec::new(WorktreeStartPoint::Head),
        provider: AgentProvider::Claude,
        pull_request_number: None,
        trust_confirmed: false,
    }
}

/// Spin until `predicate` holds.
pub(super) async fn wait_until(mut predicate: impl FnMut() -> bool) {
    let deadline = std::time::Instant::now() + WAIT;
    while !predicate() {
        assert!(
            std::time::Instant::now() < deadline,
            "timed out waiting for the clone job to make progress"
        );
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
}
