//! In-memory [`GitWorktree`] fake recording the calls the interactor makes and
//! modelling a small set of "git repositories" for the worktree spawn path.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use tokio::sync::Notify;

use super::CallJournal;
use crate::error::Result;
use crate::ports::{
    BranchDeletion, CloneWork, GitWorktree, RemoteBranches, WorktreeInspection, WorktreeRemoval,
    WorktreeStartPoint,
};

/// A hold on the fake's worktree build, so a test can observe the window in
/// which a session is accepted but not yet launched.
///
/// The real cost this stands in for is a `git fetch` plus a full checkout of a
/// large repository — the whole reason the launch moved off the request path.
/// Holding it open is what lets a test prove the `POST` answered *first*: while
/// the gate is closed, `create_worktree` / `add_worktree_checkout` park before
/// recording anything, so an empty `created` log is evidence that the build has
/// not run rather than a race that happened to be won.
#[derive(Clone)]
pub(crate) struct WorktreeGate(Arc<WorktreeGateInner>);

struct WorktreeGateInner {
    open: Mutex<bool>,
    opened: Notify,
}

impl WorktreeGate {
    /// A gate that is closed: every worktree build waits until [`Self::open`].
    pub(crate) fn closed() -> Self {
        Self(Arc::new(WorktreeGateInner {
            open: Mutex::new(false),
            opened: Notify::new(),
        }))
    }

    /// Let the held (and every later) worktree build through.
    pub(crate) fn open(&self) {
        *self.0.open.lock().unwrap() = true;
        self.0.opened.notify_waiters();
    }

    async fn wait(&self) {
        loop {
            // Register for the notification *before* re-reading the flag, so an
            // `open()` landing between the two is not missed.
            let opened = self.0.opened.notified();
            if *self.0.open.lock().unwrap() {
                return;
            }
            opened.await;
        }
    }
}

/// The commit the fake reports for a repository's `HEAD`, and for every
/// branch no test scripted otherwise — so an unscripted branch has the same
/// tree as the trusted `HEAD` and differs from it in nothing.
pub(crate) const FAKE_HEAD_COMMIT: &str = "head0000";

/// One scripted branch: the commit it resolves to, and the paths (with their
/// diffs) whose content differs from [`FAKE_HEAD_COMMIT`]'s tree there.
#[derive(Debug, Clone)]
pub(crate) struct ScriptedBranch {
    pub(crate) name: String,
    pub(crate) commit: String,
    pub(crate) changes: Vec<(String, String)>,
}

/// A single recorded `create_worktree` call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CreatedWorktree {
    pub(crate) repo_root: String,
    pub(crate) worktree_path: String,
    pub(crate) branch: String,
    pub(crate) start_point: WorktreeStartPoint,
}

/// A single recorded `add_worktree_checkout` call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CheckedOutWorktree {
    pub(crate) repo_root: String,
    pub(crate) worktree_path: String,
    pub(crate) branch: String,
}

/// A scripted answer for one of the fake's removal calls: git's outcome, or a
/// failure other than git's refusal (the repository is gone, `git` is missing).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Scripted<T> {
    /// The call returns this outcome.
    Answer(T),
    /// The call fails with a git error.
    GitFailure,
}

impl<T: Copy> Scripted<T> {
    fn into_result(self, what: &str) -> Result<T> {
        match self {
            Self::Answer(outcome) => Ok(outcome),
            Self::GitFailure => Err(crate::error::Error::Git(format!("{what} failed"))),
        }
    }
}

/// Look up `key`'s scripted answer, falling back to `default`.
fn scripted<T: Copy>(
    script: &Mutex<Vec<(String, Scripted<T>)>>,
    key: &str,
    default: T,
) -> Scripted<T> {
    script
        .lock()
        .unwrap()
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, answer)| *answer)
        .unwrap_or(Scripted::Answer(default))
}

/// Models git detection and worktree creation for the use-case tests.
///
/// `repo_roots` maps a (resolved) directory to the repository root
/// `repo_root` should return for it; a directory not in the map is "not a git
/// repo" (`Ok(None)`). `create_worktree` records its arguments unless
/// `fail_create` is set, in which case it fails like a real `git worktree add`
/// error.
#[derive(Default)]
pub(crate) struct FakeGitWorktree {
    /// Directories that "are" git repositories, mapping each to the root
    /// `repo_root` returns. Anything absent resolves to `None` (not a git repo).
    pub(crate) repo_roots: Mutex<Vec<(String, String)>>,
    /// Branch names `current_branch` should return for a given directory. A
    /// directory absent from the map resolves to `None` (no branch at launch:
    /// not a git repo, or detached HEAD). A present entry mirrors the real
    /// gateway's branch-name short form.
    pub(crate) current_branches: Mutex<Vec<(String, String)>>,
    /// The default branch `default_branch`/`fetch_remote_branches` report.
    pub(crate) default_branch: Mutex<Option<String>>,
    /// The remote `origin` URL `origin_url(path)` should return for a given
    /// directory. A directory absent from the map resolves to `None`
    /// ("origin unset" or "not a git repo"). Mirrors the real gateway's
    /// behavior, which reads `remote.origin.url` from the shared `.git/config`.
    pub(crate) origins: Mutex<Vec<(String, String)>>,
    /// The remote branches `fetch_remote_branches` reports.
    pub(crate) remote_branches: Mutex<Vec<String>>,
    /// When set, `create_worktree` fails instead of recording the call,
    /// simulating a `git worktree add` failure.
    pub(crate) fail_create: bool,
    /// When set, `current_branch` returns an error instead of a branch,
    /// simulating a `git` that is missing or broken — distinct from the `Ok(None)`
    /// a non-repo or detached HEAD produces.
    pub(crate) fail_current_branch: bool,
    /// The `create_worktree` calls made, in order.
    pub(crate) created: Mutex<Vec<CreatedWorktree>>,
    /// Scripted results for `worktree_path_for_branch`, keyed by branch name.
    /// A branch absent from the map resolves to `None` ("not checked out
    /// anywhere"); a present `(branch, path)` makes the fake report `path` as
    /// the worktree already holding that branch (driving the reuse path).
    pub(crate) checked_out_branches: Mutex<Vec<(String, String)>>,
    /// Scripted *sequences* of `worktree_path_for_branch` answers, keyed by
    /// branch name and consumed in call order — the seam for the accept→launch
    /// window, where the plan phase and the build phase each ask once and a
    /// worktree may have appeared in between.
    ///
    /// Takes precedence over [`Self::checked_out_branches`] for a branch that
    /// appears in both. Each call pops the next answer; once one answer is
    /// left it is returned for every further call, so a lookup made a third
    /// time (a retry, say) is still deterministic rather than falling off the
    /// end of the script.
    ///
    /// Scripting *this* rather than mutating `checked_out_branches` between
    /// calls is deliberate: the launch runs on a `tokio::spawn`ed task, so
    /// "mutate the map after the accept returns" would be betting on scheduler
    /// order, not stating a fact about the two lookups.
    pub(crate) branch_lookup_script: Mutex<Vec<(String, VecDeque<Option<String>>)>>,
    /// The `add_worktree_checkout` calls made, in order.
    pub(crate) checked_out: Mutex<Vec<CheckedOutWorktree>>,
    /// The paths passed to `restore_worktree_checkout`, in order. A restore
    /// is otherwise modelled as an `add_worktree_checkout` (it is recorded in
    /// [`Self::checked_out`] too).
    pub(crate) restored: Mutex<Vec<String>>,
    /// Branches `has_branch` reports absent (neither local nor on `origin`).
    /// Every other branch is present.
    pub(crate) absent_branches: Mutex<Vec<String>>,
    /// The `(repo_root, branch)` of every `has_branch` call, in order.
    pub(crate) has_branch_calls: Mutex<Vec<(String, String)>>,
    /// A [`FakeWorkspace`](super::FakeWorkspace)'s missing directories, shared
    /// so a successful `add_worktree_checkout` makes its path exist — as a
    /// real `git worktree add` creates the directory. `None` leaves the
    /// workspace untouched.
    pub(crate) workspace_missing_dirs: Option<Arc<Mutex<Vec<String>>>>,
    /// The dirs passed to `ensure_dir_trusted`, in order, so tests can assert
    /// whether (and with what path) trust-seeding was invoked.
    pub(crate) trusted: Mutex<Vec<String>>,
    /// The dirs passed to `record_dir_trust`, in order.
    pub(crate) recorded_trust: Mutex<Vec<String>>,
    /// Directories Claude Code's config already trusts, besides the
    /// repository roots (see [`Self::untrusted_repos`]).
    pub(crate) pre_trusted: Mutex<Vec<String>>,
    /// Repository roots the config does *not* trust. Every other repository
    /// root registered with [`Self::with_repo`] reads as trusted, so the many
    /// tests about something other than trust launch as a user who already
    /// trusts their repository would.
    pub(crate) untrusted_repos: Mutex<Vec<String>>,
    /// Branches with a scripted commit and changes; see
    /// [`Self::with_branch_commit`]. A test may move a branch (rewrite its
    /// `commit`) after the check, as a push between check and build would.
    pub(crate) branches: Mutex<Vec<ScriptedBranch>>,
    /// The start points `launch_commit` was asked to resolve, in order.
    pub(crate) launch_commit_calls: Mutex<Vec<WorktreeStartPoint>>,
    /// When set, every worktree build waits on this gate before recording (or
    /// failing) anything — the seam the accept-before-launch tests hold open.
    /// `None` (the default) means no wait at all, so every other test is
    /// unaffected.
    pub(crate) gate: Option<WorktreeGate>,
    /// Scripted `remove_worktree` answers, keyed by worktree path. A path
    /// absent from the map is removed ([`WorktreeRemoval::Removed`]).
    pub(crate) worktree_removal_script: Mutex<Vec<(String, Scripted<WorktreeRemoval>)>>,
    /// Scripted `delete_branch_if_merged` answers, keyed by branch name. A
    /// branch absent from the map is deleted ([`BranchDeletion::Deleted`]).
    pub(crate) branch_deletion_script: Mutex<Vec<(String, Scripted<BranchDeletion>)>>,
    /// The `(repo_root, path)` of every `remove_worktree` call, in order.
    pub(crate) removed_worktrees: Mutex<Vec<(String, String)>>,
    /// The `(repo_root, branch)` of every `delete_branch_if_merged` call, in
    /// order.
    pub(crate) deleted_branches: Mutex<Vec<(String, String)>>,
    /// The repo roots passed to `prune_worktrees`, in order.
    pub(crate) pruned: Mutex<Vec<String>>,
    /// The dirs passed to `forget_dir_trusted`, in order.
    pub(crate) forgotten: Mutex<Vec<String>>,
    /// Dirs whose `forget_dir_trusted` fails with a git error (they are still
    /// recorded in [`Self::forgotten`]).
    pub(crate) forget_failures: Mutex<Vec<String>>,
    /// Scripted `inspect_worktree` answers, keyed by path. A path absent from
    /// the map is not a worktree git knows (`None`).
    pub(crate) inspections: Mutex<Vec<(String, WorktreeInspection)>>,
    /// The `(repo_root, path)` of every `force_remove_worktree` call, in order.
    pub(crate) force_removed: Mutex<Vec<(String, String)>>,
    /// Scripted `clone_work` answers, keyed by clone path. A path absent from
    /// the map holds no work (`None`).
    pub(crate) clone_work_script: Mutex<Vec<(String, Scripted<Option<CloneWork>>)>>,
    /// The paths `clone_work` was asked about, in order.
    pub(crate) clone_work_calls: Mutex<Vec<String>>,
    /// `remove_worktree <path>`, in order, in a log a test may share with
    /// other fakes (see [`CallJournal`]).
    pub(crate) journal: CallJournal,
}

impl FakeGitWorktree {
    /// Record `remove_worktree` into `journal` as well.
    pub(crate) fn with_journal(mut self, journal: &CallJournal) -> Self {
        self.journal = journal.clone();
        self
    }

    /// Script the default branch `default_branch` reports.
    pub(crate) fn with_default_branch(self, branch: &str) -> Self {
        *self.default_branch.lock().unwrap() = Some(branch.to_owned());
        self
    }

    /// Register `dir` as a git repository rooted at `root`.
    pub(crate) fn with_repo(self, dir: &str, root: &str) -> Self {
        self.repo_roots
            .lock()
            .unwrap()
            .push((dir.to_owned(), root.to_owned()));
        self
    }

    /// Script `current_branch(dir)` to report `branch`.
    pub(crate) fn with_current_branch(self, dir: &str, branch: &str) -> Self {
        self.current_branches
            .lock()
            .unwrap()
            .push((dir.to_owned(), branch.to_owned()));
        self
    }

    /// Make `current_branch` fail outright, as a missing or broken `git` would.
    pub(crate) fn with_failing_current_branch(mut self) -> Self {
        self.fail_current_branch = true;
        self
    }

    /// Script `origin_url(path)` to report `url`.
    pub(crate) fn with_origin_url(self, path: &str, url: &str) -> Self {
        self.origins
            .lock()
            .unwrap()
            .push((path.to_owned(), url.to_owned()));
        self
    }

    /// Hold every worktree build on `gate` until the test opens it, so the
    /// accept→launch window can be observed.
    pub(crate) fn with_gate(mut self, gate: &WorktreeGate) -> Self {
        self.gate = Some(gate.clone());
        self
    }

    /// Script `worktree_path_for_branch(_, branch)` to report `path` — i.e.
    /// `branch` is already checked out in the worktree at `path` (driving the
    /// `UseRemoteBranch` reuse path).
    pub(crate) fn with_branch_checked_out(self, branch: &str, path: &str) -> Self {
        self.checked_out_branches
            .lock()
            .unwrap()
            .push((branch.to_owned(), path.to_owned()));
        self
    }

    /// Script successive `worktree_path_for_branch(_, branch)` answers, consumed
    /// in call order — e.g. `[None, Some(path)]` for a branch that is not
    /// checked out when the accept phase plans the launch and *is* by the time
    /// the launch task builds it. See [`Self::branch_lookup_script`] for how an
    /// exhausted script behaves.
    pub(crate) fn with_branch_lookups(
        self,
        branch: &str,
        answers: impl IntoIterator<Item = Option<&'static str>>,
    ) -> Self {
        let answers: VecDeque<Option<String>> = answers
            .into_iter()
            .map(|answer| answer.map(str::to_owned))
            .collect();
        assert!(
            !answers.is_empty(),
            "a scripted branch lookup needs at least one answer to fall back on"
        );
        self.branch_lookup_script
            .lock()
            .unwrap()
            .push((branch.to_owned(), answers));
        self
    }

    /// Script `has_branch(_, branch)` to report that `branch` exists neither
    /// locally nor on `origin`.
    pub(crate) fn with_absent_branch(self, branch: &str) -> Self {
        self.absent_branches.lock().unwrap().push(branch.to_owned());
        self
    }

    /// Make every successful `add_worktree_checkout` create its directory in
    /// the workspace whose missing directories `missing_dirs` is (see
    /// [`FakeWorkspace::missing_dirs_handle`](super::FakeWorkspace::missing_dirs_handle)).
    pub(crate) fn with_checkouts_creating_dirs_in(
        mut self,
        missing_dirs: Arc<Mutex<Vec<String>>>,
    ) -> Self {
        self.workspace_missing_dirs = Some(missing_dirs);
        self
    }

    /// Make every worktree build fail like a real `git worktree add` error.
    pub(crate) fn with_failing_worktree_add(mut self) -> Self {
        self.fail_create = true;
        self
    }

    /// Make the repository root `root` untrusted in Claude Code's config.
    pub(crate) fn with_untrusted_repo(self, root: &str) -> Self {
        self.untrusted_repos.lock().unwrap().push(root.to_owned());
        self
    }

    /// Mark `dir` as already trusted in Claude Code's config.
    pub(crate) fn with_trusted_dir(self, dir: &str) -> Self {
        self.pre_trusted.lock().unwrap().push(dir.to_owned());
        self
    }

    /// Script branch `name` to resolve to `commit`, whose tree differs from
    /// the trusted `HEAD` at each `(path, diff)` of `changes`.
    pub(crate) fn with_branch_commit(
        self,
        name: &str,
        commit: &str,
        changes: &[(&str, &str)],
    ) -> Self {
        self.branches.lock().unwrap().push(ScriptedBranch {
            name: name.to_owned(),
            commit: commit.to_owned(),
            changes: changes
                .iter()
                .map(|(path, diff)| ((*path).to_owned(), (*diff).to_owned()))
                .collect(),
        });
        self
    }

    /// The commit branch `name` resolves to.
    fn branch_commit(&self, name: &str) -> String {
        self.branches
            .lock()
            .unwrap()
            .iter()
            .find(|branch| branch.name == name)
            .map_or_else(
                || FAKE_HEAD_COMMIT.to_owned(),
                |branch| branch.commit.clone(),
            )
    }

    /// The commit a build from `start_point` checks out.
    fn start_point_commit(&self, start_point: &WorktreeStartPoint) -> String {
        match start_point {
            WorktreeStartPoint::Head => FAKE_HEAD_COMMIT.to_owned(),
            WorktreeStartPoint::RemoteBranch(name) | WorktreeStartPoint::UseRemoteBranch(name) => {
                self.branch_commit(name)
            }
        }
    }

    /// The scripted changes between `FAKE_HEAD_COMMIT` and `commit`.
    fn changes_at(&self, commit: &str) -> Vec<(String, String)> {
        self.branches
            .lock()
            .unwrap()
            .iter()
            .find(|branch| branch.commit == commit)
            .map(|branch| branch.changes.clone())
            .unwrap_or_default()
    }

    /// Script `remove_worktree(_, path)` to answer `answer`.
    pub(crate) fn with_worktree_removal(
        self,
        path: &str,
        answer: Scripted<WorktreeRemoval>,
    ) -> Self {
        self.worktree_removal_script
            .lock()
            .unwrap()
            .push((path.to_owned(), answer));
        self
    }

    /// Script `delete_branch_if_merged(_, branch)` to answer `answer`, and
    /// `is_branch_merged(_, branch)` to agree with it (`Deleted` is merged,
    /// `KeptUnmerged` is not, `Absent` is no such branch, a failure is an
    /// error).
    pub(crate) fn with_branch_deletion(
        self,
        branch: &str,
        answer: Scripted<BranchDeletion>,
    ) -> Self {
        self.branch_deletion_script
            .lock()
            .unwrap()
            .push((branch.to_owned(), answer));
        self
    }

    /// Script `inspect_worktree(path)` to report a worktree of `repo_root`,
    /// with or without uncommitted work.
    pub(crate) fn with_inspection(self, path: &str, repo_root: &str, dirty: bool) -> Self {
        self.inspections.lock().unwrap().push((
            path.to_owned(),
            WorktreeInspection {
                repo_root: repo_root.to_owned(),
                dirty,
            },
        ));
        self
    }

    /// Make `forget_dir_trusted(dir)` fail.
    pub(crate) fn with_forget_failure(self, dir: &str) -> Self {
        self.forget_failures.lock().unwrap().push(dir.to_owned());
        self
    }

    /// Script `clone_work(path)` to answer `answer`.
    pub(crate) fn with_clone_work(self, path: &str, answer: Scripted<Option<CloneWork>>) -> Self {
        self.clone_work_script
            .lock()
            .unwrap()
            .push((path.to_owned(), answer));
        self
    }

    /// True iff no removal-side call (`remove_worktree`,
    /// `force_remove_worktree`, `delete_branch_if_merged`, `prune_worktrees`,
    /// `forget_dir_trusted`) was made.
    pub(crate) fn removal_untouched(&self) -> bool {
        self.removed_worktrees.lock().unwrap().is_empty()
            && self.force_removed.lock().unwrap().is_empty()
            && self.deleted_branches.lock().unwrap().is_empty()
            && self.pruned.lock().unwrap().is_empty()
            && self.forgotten.lock().unwrap().is_empty()
    }

    /// The next scripted answer for `branch`, or `None` when the branch is not
    /// scripted at all (the caller then falls back to `checked_out_branches`).
    fn next_scripted_lookup(&self, branch: &str) -> Option<Option<String>> {
        let mut script = self.branch_lookup_script.lock().unwrap();
        let (_, answers) = script.iter_mut().find(|(name, _)| name == branch)?;
        // Keep the last answer in place so every further call repeats it.
        if answers.len() > 1 {
            answers.pop_front()
        } else {
            answers.front().cloned()
        }
    }
}

#[async_trait]
impl GitWorktree for FakeGitWorktree {
    async fn repo_root(&self, path: &str) -> Result<Option<String>> {
        Ok(self
            .repo_roots
            .lock()
            .unwrap()
            .iter()
            .find(|(dir, _)| dir == path)
            .map(|(_, root)| root.clone()))
    }

    async fn current_branch(&self, path: &str) -> Result<Option<String>> {
        if self.fail_current_branch {
            return Err(crate::error::Error::Git("git rev-parse failed".into()));
        }
        Ok(self
            .current_branches
            .lock()
            .unwrap()
            .iter()
            .find(|(dir, _)| dir == path)
            .map(|(_, branch)| branch.clone()))
    }

    async fn default_branch(&self, _repo_root: &str) -> Result<Option<String>> {
        Ok(self.default_branch.lock().unwrap().clone())
    }

    async fn origin_url(&self, path: &str) -> Result<Option<String>> {
        Ok(self
            .origins
            .lock()
            .unwrap()
            .iter()
            .find(|(dir, _)| dir == path)
            .map(|(_, url)| url.clone()))
    }

    async fn fetch_remote_branches(&self, _repo_root: &str) -> Result<RemoteBranches> {
        Ok(RemoteBranches {
            default_branch: self.default_branch.lock().unwrap().clone(),
            branches: self.remote_branches.lock().unwrap().clone(),
        })
    }

    async fn create_worktree(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
        start_point: WorktreeStartPoint,
    ) -> Result<()> {
        if let Some(gate) = &self.gate {
            gate.wait().await;
        }
        if self.fail_create {
            return Err(crate::error::Error::Git("worktree add failed".into()));
        }
        self.created.lock().unwrap().push(CreatedWorktree {
            repo_root: repo_root.to_owned(),
            worktree_path: worktree_path.to_owned(),
            branch: branch.to_owned(),
            start_point,
        });
        Ok(())
    }

    async fn worktree_path_for_branch(
        &self,
        _repo_root: &str,
        branch: &str,
    ) -> Result<Option<String>> {
        if let Some(scripted) = self.next_scripted_lookup(branch) {
            return Ok(scripted);
        }
        Ok(self
            .checked_out_branches
            .lock()
            .unwrap()
            .iter()
            .find(|(name, _)| name == branch)
            .map(|(_, path)| path.clone()))
    }

    async fn add_worktree_checkout(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
    ) -> Result<()> {
        if let Some(gate) = &self.gate {
            gate.wait().await;
        }
        if self.fail_create {
            return Err(crate::error::Error::Git("worktree add failed".into()));
        }
        self.checked_out.lock().unwrap().push(CheckedOutWorktree {
            repo_root: repo_root.to_owned(),
            worktree_path: worktree_path.to_owned(),
            branch: branch.to_owned(),
        });
        if let Some(missing) = &self.workspace_missing_dirs {
            missing.lock().unwrap().retain(|dir| dir != worktree_path);
        }
        Ok(())
    }

    async fn restore_worktree_checkout(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
    ) -> Result<()> {
        self.restored.lock().unwrap().push(worktree_path.to_owned());
        self.add_worktree_checkout(repo_root, worktree_path, branch)
            .await
    }

    async fn has_branch(&self, repo_root: &str, branch: &str) -> Result<bool> {
        self.has_branch_calls
            .lock()
            .unwrap()
            .push((repo_root.to_owned(), branch.to_owned()));
        Ok(!self
            .absent_branches
            .lock()
            .unwrap()
            .iter()
            .any(|absent| absent == branch))
    }

    async fn ensure_dir_trusted(&self, dir: &str) -> Result<()> {
        self.trusted.lock().unwrap().push(dir.to_owned());
        Ok(())
    }

    async fn is_dir_trusted(&self, dir: &str) -> Result<bool> {
        let is_trusted_repo = self
            .repo_roots
            .lock()
            .unwrap()
            .iter()
            .any(|(_, root)| root == dir)
            && !self
                .untrusted_repos
                .lock()
                .unwrap()
                .iter()
                .any(|root| root == dir);
        let has = |list: &Mutex<Vec<String>>| list.lock().unwrap().iter().any(|d| d == dir);
        Ok(is_trusted_repo
            || has(&self.pre_trusted)
            || has(&self.trusted)
            || has(&self.recorded_trust))
    }

    async fn record_dir_trust(&self, dir: &str) -> Result<()> {
        self.recorded_trust.lock().unwrap().push(dir.to_owned());
        Ok(())
    }

    async fn launch_commit(
        &self,
        _repo_root: &str,
        start_point: &WorktreeStartPoint,
    ) -> Result<String> {
        self.launch_commit_calls
            .lock()
            .unwrap()
            .push(start_point.clone());
        Ok(self.start_point_commit(start_point))
    }

    async fn head_commit(&self, dir: &str) -> Result<String> {
        let created = self
            .created
            .lock()
            .unwrap()
            .iter()
            .find(|c| c.worktree_path == dir)
            .map(|c| c.start_point.clone());
        if let Some(start_point) = created {
            return Ok(self.start_point_commit(&start_point));
        }
        let checked_out = self
            .checked_out
            .lock()
            .unwrap()
            .iter()
            .find(|c| c.worktree_path == dir)
            .map(|c| c.branch.clone());
        if let Some(branch) = checked_out {
            return Ok(self.branch_commit(&branch));
        }
        // A worktree the fake did not build (one a branch lookup reports) is
        // on that branch.
        let held = self
            .checked_out_branches
            .lock()
            .unwrap()
            .iter()
            .find(|(_, path)| path == dir)
            .map(|(branch, _)| branch.clone());
        Ok(held.map_or_else(
            || FAKE_HEAD_COMMIT.to_owned(),
            |branch| self.branch_commit(&branch),
        ))
    }

    async fn changed_paths(&self, _repo_root: &str, from: &str, to: &str) -> Result<Vec<String>> {
        assert_eq!(
            from, FAKE_HEAD_COMMIT,
            "changes are compared against the trusted HEAD"
        );
        Ok(self
            .changes_at(to)
            .into_iter()
            .map(|(path, _)| path)
            .collect())
    }

    async fn file_diff(
        &self,
        _repo_root: &str,
        _from: &str,
        to: &str,
        path: &str,
    ) -> Result<String> {
        Ok(self
            .changes_at(to)
            .into_iter()
            .find(|(p, _)| p == path)
            .map(|(_, diff)| diff)
            .unwrap_or_default())
    }

    async fn remove_worktree(&self, repo_root: &str, path: &str) -> Result<WorktreeRemoval> {
        self.journal.record(format!("remove_worktree {path}"));
        self.removed_worktrees
            .lock()
            .unwrap()
            .push((repo_root.to_owned(), path.to_owned()));
        scripted(
            &self.worktree_removal_script,
            path,
            WorktreeRemoval::Removed,
        )
        .into_result("worktree remove")
    }

    async fn delete_branch_if_merged(
        &self,
        repo_root: &str,
        branch: &str,
    ) -> Result<BranchDeletion> {
        self.deleted_branches
            .lock()
            .unwrap()
            .push((repo_root.to_owned(), branch.to_owned()));
        scripted(
            &self.branch_deletion_script,
            branch,
            BranchDeletion::Deleted,
        )
        .into_result("branch -d")
    }

    async fn is_branch_merged(&self, _repo_root: &str, branch: &str) -> Result<Option<bool>> {
        Ok(
            match scripted(
                &self.branch_deletion_script,
                branch,
                BranchDeletion::Deleted,
            )
            .into_result("merge-base --is-ancestor")?
            {
                BranchDeletion::Deleted => Some(true),
                BranchDeletion::KeptUnmerged => Some(false),
                BranchDeletion::Absent => None,
            },
        )
    }

    async fn prune_worktrees(&self, repo_root: &str) -> Result<()> {
        self.pruned.lock().unwrap().push(repo_root.to_owned());
        Ok(())
    }

    async fn forget_dir_trusted(&self, dir: &str) -> Result<()> {
        self.forgotten.lock().unwrap().push(dir.to_owned());
        if self
            .forget_failures
            .lock()
            .unwrap()
            .iter()
            .any(|d| d == dir)
        {
            return Err(crate::error::Error::Git("forget trust failed".into()));
        }
        Ok(())
    }

    async fn inspect_worktree(&self, path: &str) -> Result<Option<WorktreeInspection>> {
        Ok(self
            .inspections
            .lock()
            .unwrap()
            .iter()
            .find(|(p, _)| p == path)
            .map(|(_, inspection)| inspection.clone()))
    }

    async fn force_remove_worktree(&self, repo_root: &str, path: &str) -> Result<()> {
        self.force_removed
            .lock()
            .unwrap()
            .push((repo_root.to_owned(), path.to_owned()));
        Ok(())
    }

    async fn clone_work(&self, path: &str) -> Result<Option<CloneWork>> {
        self.clone_work_calls.lock().unwrap().push(path.to_owned());
        scripted(&self.clone_work_script, path, None).into_result("clone work")
    }
}
