//! In-memory [`GitWorktree`] fake recording the calls the interactor makes and
//! modelling a small set of "git repositories" for the worktree spawn path.
//!
//! The fake's state, its builders and the scripted answers live here; the
//! port's methods are in [`git_worktree`], and the hold a test puts on the
//! worktree build in [`worktree_gate`].
//!
//! [`GitWorktree`]: crate::ports::GitWorktree

mod git_worktree;
mod worktree_gate;
pub(crate) use worktree_gate::WorktreeGate;

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use super::CallJournal;
use crate::error::Result;
use crate::ports::{
    BranchDeletion, CloneWork, WorktreeInspection, WorktreeRemoval, WorktreeStartPoint,
};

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

/// One scripted merge base: `commit`'s merge base with any other commit is
/// `base`, and the paths (with their diffs) whose content differs between the
/// two.
#[derive(Debug, Clone)]
pub(crate) struct ScriptedMergeBase {
    pub(crate) commit: String,
    pub(crate) base: String,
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
    /// Scripted `merge_base` answers; see [`Self::with_merge_base`]. An
    /// unscripted commit's merge base is [`FAKE_HEAD_COMMIT`] (it was cut from
    /// the default branch's tip), and a commit's merge base with itself is
    /// itself.
    pub(crate) merge_bases: Mutex<Vec<ScriptedMergeBase>>,
    /// Commits that share no history with any other; see
    /// [`Self::with_unrelated_history`].
    pub(crate) unrelated_commits: Mutex<Vec<String>>,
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
    /// The linked worktrees made from each clone, keyed by clone path.
    /// `clone_work` counts each as work until it is removed (by a
    /// `remove_worktree` that answers [`WorktreeRemoval::Removed`], or by
    /// `force_remove_worktree`), as git would once the removal pruned it;
    /// `clone_work_disregarding` counts each unless told to disregard it.
    pub(crate) clone_worktrees: Mutex<Vec<(String, Vec<String>)>>,
    /// The clone paths `clone_work_disregarding` was asked about, with the
    /// worktree paths it was told to disregard, in order.
    pub(crate) clone_work_disregarding_calls: Mutex<Vec<(String, Vec<String>)>>,
    /// Scripted `has_ignored_files` answers, keyed by clone path. A path
    /// absent from the map holds no ignored file (`false`).
    pub(crate) ignored_files_script: Mutex<Vec<(String, Scripted<bool>)>>,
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

    /// Script the merge base of `commit` with any other commit to be `base`,
    /// whose tree differs from `commit`'s at each `(path, diff)` of `changes`.
    pub(crate) fn with_merge_base(
        self,
        commit: &str,
        base: &str,
        changes: &[(&str, &str)],
    ) -> Self {
        self.merge_bases.lock().unwrap().push(ScriptedMergeBase {
            commit: commit.to_owned(),
            base: base.to_owned(),
            changes: changes
                .iter()
                .map(|(path, diff)| ((*path).to_owned(), (*diff).to_owned()))
                .collect(),
        });
        self
    }

    /// Script `commit` to share no history with any other commit, so that
    /// `merge_base` of it with another answers `None`.
    pub(crate) fn with_unrelated_history(self, commit: &str) -> Self {
        self.unrelated_commits
            .lock()
            .unwrap()
            .push(commit.to_owned());
        self
    }

    /// The changes between `from` and `to`: those scripted for the merge
    /// base `from` of `to`, else those scripted between [`FAKE_HEAD_COMMIT`]
    /// and `to`.
    fn changes_between(&self, from: &str, to: &str) -> Vec<(String, String)> {
        if from == FAKE_HEAD_COMMIT {
            return self.changes_at(to);
        }
        self.merge_bases
            .lock()
            .unwrap()
            .iter()
            .find(|scripted| scripted.commit == to && scripted.base == from)
            .map(|scripted| scripted.changes.clone())
            .unwrap_or_else(|| {
                panic!(
                    "changes are compared against the trusted HEAD or a scripted merge base, \
                     not {from}"
                )
            })
    }

    /// The commit `rev` names: a remote-tracking branch (`origin/<name>`,
    /// `refs/remotes/origin/<name>`) resolves as the branch does, anything
    /// else is taken to be a commit already.
    fn resolve_rev(&self, rev: &str) -> String {
        match rev
            .strip_prefix("refs/remotes/origin/")
            .or_else(|| rev.strip_prefix("origin/"))
        {
            Some(name) => self.branch_commit(name),
            None => rev.to_owned(),
        }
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

    /// Script `has_ignored_files(path)` to answer `answer`.
    pub(crate) fn with_ignored_files(self, path: &str, answer: Scripted<bool>) -> Self {
        self.ignored_files_script
            .lock()
            .unwrap()
            .push((path.to_owned(), answer));
        self
    }

    /// Make the clone at `path` hold linked worktrees at `worktrees`, which
    /// `clone_work` counts as work until they are removed and
    /// `clone_work_disregarding` unless disregarded; past them, both answer
    /// what `clone_work(path)` is scripted to.
    pub(crate) fn with_clone_worktrees(self, path: &str, worktrees: &[&str]) -> Self {
        self.clone_worktrees.lock().unwrap().push((
            path.to_owned(),
            worktrees.iter().map(|wt| (*wt).to_owned()).collect(),
        ));
        self
    }

    /// The linked worktrees scripted for the clone at `path`.
    fn clone_worktrees_of(&self, path: &str) -> impl Iterator<Item = String> {
        self.clone_worktrees
            .lock()
            .unwrap()
            .iter()
            .filter(|(clone, _)| clone == path)
            .flat_map(|(_, worktrees)| worktrees.clone())
            .collect::<Vec<_>>()
            .into_iter()
    }

    /// Whether the worktree at `path` was removed: by a `remove_worktree`
    /// whose answer is [`WorktreeRemoval::Removed`], or by
    /// `force_remove_worktree`.
    fn worktree_removed(&self, path: &str) -> bool {
        let removed = self
            .removed_worktrees
            .lock()
            .unwrap()
            .iter()
            .any(|(_, removed)| removed == path)
            && scripted(
                &self.worktree_removal_script,
                path,
                WorktreeRemoval::Removed,
            ) == Scripted::Answer(WorktreeRemoval::Removed);
        removed
            || self
                .force_removed
                .lock()
                .unwrap()
                .iter()
                .any(|(_, removed)| removed == path)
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
