//! Detecting git repositories, and creating and removing per-session git
//! worktrees.

use async_trait::async_trait;

use crate::error::Result;
use crate::ports::{
    BranchDeletion, CloneWork, RemoteBranches, WorktreeInspection, WorktreeRemoval,
    WorktreeStartPoint,
};

/// Detects git repositories, and creates and removes per-session git worktrees.
///
/// All `git` subprocess interaction is isolated behind this port: the domain
/// asks for repository facts (is this a git repo, what is its default branch,
/// what remote branches exist) and for a worktree to be created or removed,
/// and the gateway shells out to `git`. Every method takes the repository path
/// explicitly (the gateway always invokes `git -C <repo>`), so the port is
/// stateless and cwd-independent — mirroring the [`TmuxDriver`] port.
///
/// [`TmuxDriver`]: crate::ports::TmuxDriver
#[async_trait]
pub trait GitWorktree: Send + Sync {
    /// The working-tree root containing `path`, or `None` when `path` is not
    /// inside a git repository.
    ///
    /// Runs `git -C <path> rev-parse --show-toplevel`: a non-zero exit (not a
    /// git repo) is the `None` signal, not an error to propagate. The returned
    /// root has any trailing newline trimmed. Lightweight: no fetch.
    ///
    /// Note: this returns the **working tree's** top, which is the linked
    /// worktree path itself when `path` lives inside a linked git worktree —
    /// not the original clone. For a cross-worktree repository identity,
    /// pair this with [`Self::origin_url`] and the
    /// [`crate::identity_key`] / [`crate::display_name`] helpers.
    async fn repo_root(&self, path: &str) -> Result<Option<String>>;

    /// The local branch name currently checked out under `path`, or `None`
    /// when `path` is not inside a git repository OR when HEAD is detached.
    ///
    /// Runs `git -C <path> rev-parse --abbrev-ref HEAD`: a non-zero exit (not a
    /// git repo) and an output of the literal `HEAD` (detached) are both the
    /// `None` signal, not errors to propagate. The returned name has any
    /// trailing newline trimmed. Lightweight: no fetch. Mirrors the
    /// `Option`-returning shape of [`Self::repo_root`].
    async fn current_branch(&self, path: &str) -> Result<Option<String>>;

    /// The repository's default branch short name (e.g. `main`), or `None` when
    /// it is unset.
    ///
    /// Runs `git -C <repo_root> symbolic-ref --short refs/remotes/origin/HEAD`
    /// (e.g. `origin/main`) and strips the `origin/` prefix. A non-zero exit
    /// (`origin/HEAD` unset) is the `None` signal. Best-effort: no fetch.
    async fn default_branch(&self, repo_root: &str) -> Result<Option<String>>;

    /// The repository's `origin` remote URL (e.g. `git@github.com:x7c1/delta`
    /// or `https://github.com/x7c1/delta.git`), or `None` when `remote.origin.url`
    /// is unset (or the path is not inside a git repository).
    ///
    /// Runs `git -C <path> config --get remote.origin.url`: a non-zero exit
    /// (no remote, or not a git repo) is the `None` signal, not an error to
    /// propagate. The returned URL has any trailing newline trimmed.
    /// Lightweight: no fetch.
    ///
    /// Because `remote.origin.url` lives in the shared `.git/config`, calling
    /// this from a linked worktree returns the same URL as the main working
    /// tree — repository identity is stable across worktrees. Feeds the
    /// repository-identity helpers ([`crate::identity_key`] /
    /// [`crate::display_name`]) used by the Repository tab to bundle multiple
    /// local clones of the same upstream under one identity, and by the
    /// navigator to render a short `org/repo` label on each session card.
    async fn origin_url(&self, path: &str) -> Result<Option<String>>;

    /// Fetch the remote and list its branches, recomputing the default branch.
    ///
    /// Runs `git -C <repo_root> fetch --prune` first (the "always latest" path),
    /// then lists remote branches via `for-each-ref` over `refs/remotes/origin`
    /// (excluding the `origin/HEAD` symref) with the `origin/` prefix stripped,
    /// and recomputes the default branch.
    async fn fetch_remote_branches(&self, repo_root: &str) -> Result<RemoteBranches>;

    /// Create a new worktree at `worktree_path` on a new branch `branch`,
    /// starting from `start_point`.
    ///
    /// For [`WorktreeStartPoint::Head`]:
    /// `git -C <repo_root> worktree add -b <branch> <worktree_path> HEAD`.
    /// For [`WorktreeStartPoint::RemoteBranch`]: first
    /// `git -C <repo_root> fetch origin <name>`, then
    /// `git -C <repo_root> worktree add -b <branch> <worktree_path> origin/<name>`.
    /// A `git` failure surfaces its stderr in the error.
    async fn create_worktree(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
        start_point: WorktreeStartPoint,
    ) -> Result<()>;

    /// The absolute path of the worktree that currently has local branch
    /// `branch` checked out, or `None` when no worktree has it checked out.
    ///
    /// Parses `git -C <repo_root> worktree list --porcelain`, matching the
    /// `branch refs/heads/<branch>` entry against the *local* branch short
    /// name. This includes the main working tree, so a branch checked out in
    /// the main tree is reported (and can be reused) just like one in a
    /// secondary worktree. Backs the `UseRemoteBranch` reuse path.
    ///
    /// A worktree git marks `prunable` (its directory no longer exists) is
    /// treated as absent: there is nothing to launch in, so the caller plans a
    /// fresh worktree instead, and [`Self::add_worktree_checkout`] clears the
    /// stale registration before checking the branch out again.
    async fn worktree_path_for_branch(
        &self,
        repo_root: &str,
        branch: &str,
    ) -> Result<Option<String>>;

    /// True iff [`Self::add_worktree_checkout`] has `branch` to check out in
    /// `repo_root`: the local branch `refs/heads/<branch>` exists, or the
    /// remote-tracking branch `refs/remotes/origin/<branch>` does.
    ///
    /// Runs `git -C <repo_root> show-ref --verify --quiet` for each ref; a
    /// non-zero exit is the "no such ref" signal, not an error to propagate.
    /// Lightweight: no fetch, so a branch on `origin` that this clone has never
    /// fetched reads as absent.
    async fn has_branch(&self, repo_root: &str, branch: &str) -> Result<bool>;

    /// Create a new worktree at `worktree_path` that checks out the existing
    /// local branch `branch` itself (NOT a fresh `delta-<id>` branch).
    ///
    /// First `git -C <repo_root> fetch origin <branch>` so the branch reflects
    /// the latest remote tip. Then, if local branch `branch` already exists,
    /// `git -C <repo_root> worktree add <worktree_path> <branch>`; otherwise
    /// `git -C <repo_root> worktree add --track -b <branch> <worktree_path>
    /// origin/<branch>`, creating a local branch tracking the remote one and
    /// checking it out. The parent of `worktree_path` is created first (the
    /// worktree base may not exist yet), mirroring [`Self::create_worktree`].
    /// Before `worktree add`, `git worktree prune` drops registrations whose
    /// directory is gone: git still counts the branch as checked out in such a
    /// worktree and would refuse to check it out again. `prune` leaves live and
    /// locked worktrees alone, so a locked stale entry still fails the add.
    /// A `git` failure surfaces its stderr in the error.
    async fn add_worktree_checkout(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
    ) -> Result<()>;

    /// Check `branch` out again in a new worktree at `worktree_path` — the
    /// rebuild of a vanished worktree a closed session is resumed into.
    ///
    /// The session's own branch is what is restored, and it may hold commits
    /// never pushed or be gone from `origin` after its pull request merged, so
    /// when local branch `branch` exists it is checked out as it is with **no
    /// fetch** (`git -C <repo_root> worktree add <worktree_path> <branch>`):
    /// `origin` need not be reachable. When only `origin/<branch>` is left,
    /// this is [`Self::add_worktree_checkout`] — fetch, then a new local branch
    /// tracking it — whose fetch failure is the error. Either way the parent of
    /// `worktree_path` is created and stale worktree registrations are pruned
    /// first, as there. A `git` failure surfaces its stderr in the error.
    async fn restore_worktree_checkout(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
    ) -> Result<()>;

    /// Ensure `dir` is marked trusted in Claude Code's user config so the
    /// interactive workspace-trust dialog does not block a programmatic launch in
    /// a fresh directory. Writes `projects.<dir>.hasTrustDialogAccepted = true` to
    /// the user's `~/.claude.json`. Idempotent: a no-op if already trusted.
    ///
    /// This trust-seeding concern is folded into the `GitWorktree` port (rather
    /// than its own port) deliberately: a separate port would add another generic
    /// type parameter to `Interactor`/`SessionContext`, rippling across many
    /// files. Both this and the git facts above are "what the gateway knows about
    /// git working directories", so they share one port.
    async fn ensure_dir_trusted(&self, dir: &str) -> Result<()>;

    /// Whether Claude Code's user config records the workspace-trust dialog as
    /// accepted for exactly `dir` (`projects.<dir>.hasTrustDialogAccepted`).
    ///
    /// The read half of the launch-trust rule: a worktree Delta builds is
    /// pre-accepted only when the repository it came from is trusted. A
    /// missing config file or entry is `false`; a config file that does not
    /// parse is an error, since the user's decision cannot be read.
    async fn is_dir_trusted(&self, dir: &str) -> Result<bool>;

    /// Record that the user trusts `dir` — a repository root they confirmed in
    /// Delta's launch confirmation — by writing only
    /// `projects.<dir>.hasTrustDialogAccepted = true`, the key Claude Code's
    /// own trust dialog writes when accepted there. Idempotent.
    async fn record_dir_trust(&self, dir: &str) -> Result<()>;

    /// The commit a worktree built from `start_point` in the repository at
    /// `repo_root` would check out, running the same fetch the build runs
    /// first for a remote start point.
    ///
    /// `Head` is the current `HEAD`; `RemoteBranch(name)` is the fetched
    /// `origin/<name>`; `UseRemoteBranch(name)` is the local branch `<name>`
    /// when one exists (the build checks it out, or reuses the worktree
    /// holding it), otherwise the fetched `origin/<name>`.
    async fn launch_commit(
        &self,
        repo_root: &str,
        start_point: &WorktreeStartPoint,
    ) -> Result<String>;

    /// The commit `HEAD` is on in the working tree at `dir`.
    async fn head_commit(&self, dir: &str) -> Result<String>;

    /// Every path whose content differs between the trees of commits `from`
    /// and `to` in the repository at `repo_root` (`git diff --name-only`, with
    /// renames reported as their two sides). Read from git objects only.
    async fn changed_paths(&self, repo_root: &str, from: &str, to: &str) -> Result<Vec<String>>;

    /// The unified diff of `path` between the trees of commits `from` and `to`
    /// in the repository at `repo_root`, rendered by git itself (no external
    /// diff driver or textconv filter). Read from git objects only.
    async fn file_diff(&self, repo_root: &str, from: &str, to: &str, path: &str) -> Result<String>;

    /// The best common ancestor of commits `a` and `b` in the repository at
    /// `repo_root` (`git merge-base`), or `None` when the two share no
    /// history. Read from git objects only; no fetch.
    async fn merge_base(&self, repo_root: &str, a: &str, b: &str) -> Result<Option<String>>;

    /// Remove the linked worktree at `path` from the repository at
    /// `repo_root`, **only if it holds no work**.
    ///
    /// Runs `git -C <repo_root> worktree remove <path>` without `--force`, so
    /// git itself refuses a worktree with modified or untracked files: that
    /// refusal is [`WorktreeRemoval::KeptDirty`] and the worktree is left as it
    /// was. A worktree whose directory is already gone is removed (git drops
    /// its administrative entry). Any other failure — the repository is gone,
    /// the worktree is locked, `git` is missing — is an error.
    async fn remove_worktree(&self, repo_root: &str, path: &str) -> Result<WorktreeRemoval>;

    /// Delete local branch `branch` in the repository at `repo_root`, **only
    /// if it is merged**.
    ///
    /// Runs `git -C <repo_root> branch -d <branch>` (never `-D`), which git
    /// refuses for a branch not merged into its upstream, or into `HEAD` when
    /// it has no upstream: that refusal is [`BranchDeletion::KeptUnmerged`].
    /// A branch that does not exist is [`BranchDeletion::Absent`]. Any other
    /// failure (for example the branch is still checked out in a worktree) is
    /// an error.
    async fn delete_branch_if_merged(
        &self,
        repo_root: &str,
        branch: &str,
    ) -> Result<BranchDeletion>;

    /// Whether local branch `branch` in the repository at `repo_root` is
    /// merged, as [`Self::delete_branch_if_merged`] judges it — without
    /// deleting anything.
    ///
    /// The same test `git branch -d` makes: `branch` is an ancestor of its
    /// upstream when it has one that resolves, of `HEAD` otherwise. `None`
    /// when the branch does not exist, as [`BranchDeletion::Absent`] says it.
    /// Any other failure — the repository is gone, `git` is missing — is an
    /// error.
    async fn is_branch_merged(&self, repo_root: &str, branch: &str) -> Result<Option<bool>>;

    /// Drop the administrative entries of worktrees whose directories no
    /// longer exist: `git -C <repo_root> worktree prune`.
    async fn prune_worktrees(&self, repo_root: &str) -> Result<()>;

    /// Remove `dir`'s entry from Claude Code's user config — the inverse of
    /// [`Self::ensure_dir_trusted`], for a worktree Delta has removed.
    ///
    /// Deletes the whole `projects.<dir>` key from `~/.claude.json` and leaves
    /// every other key as it was. A missing config file or a missing entry is
    /// not an error (there is nothing to forget); a config file that does not
    /// parse is an error and is left untouched.
    async fn forget_dir_trusted(&self, dir: &str) -> Result<()>;

    /// What git says about the directory `path` as a linked worktree: the
    /// repository it belongs to and whether it holds uncommitted work, or
    /// `None` when git does not know it as a worktree.
    ///
    /// `None` covers a directory whose repository has forgotten it (a
    /// `git worktree prune` ran after the directory was left behind), whose
    /// repository is gone, that is not a git working tree at all, or that
    /// merely lies inside some other working tree. Otherwise `repo_root` is
    /// the repository's main working tree (the first entry of
    /// `git worktree list --porcelain`) and `dirty` is whether
    /// `git status --porcelain` lists anything — modified, staged or untracked
    /// files, exactly what `git worktree remove` refuses over. Any other
    /// failure (`git` missing) is an error.
    async fn inspect_worktree(&self, path: &str) -> Result<Option<WorktreeInspection>>;

    /// Remove the linked worktree at `path` from the repository at
    /// `repo_root` **even when it holds work**: `git -C <repo_root> worktree
    /// remove --force <path>`.
    ///
    /// Only for a removal the user explicitly asked for with the loss of the
    /// worktree's changes spelled out; every automatic removal goes through
    /// [`Self::remove_worktree`]. The worktree's branch is left alone. Any
    /// failure is an error.
    async fn force_remove_worktree(&self, repo_root: &str, path: &str) -> Result<()>;

    /// The work in the clone at `path` that keeps Delta from removing it, or
    /// `None` when it holds none.
    ///
    /// Runs `git worktree prune` in the clone first, then checks, in this
    /// order, and answers the first that finds work: a worktree besides the
    /// clone itself (`git worktree list --porcelain`,
    /// [`CloneWork::Worktree`]), uncommitted changes (`git status
    /// --porcelain`, untracked files included, [`CloneWork::Uncommitted`]),
    /// commits on no remote (`git rev-list --branches --not --remotes`,
    /// [`CloneWork::UnpushedCommits`]) and a stash (`git stash list`,
    /// [`CloneWork::Stash`]). Changes nothing but the pruned worktree entries.
    /// Any git failure is an error.
    async fn clone_work(&self, path: &str) -> Result<Option<CloneWork>>;

    /// [`Self::clone_work`] as it would answer once the linked worktrees at
    /// `disregarded` were gone: a worktree made from the clone at one of
    /// those paths (compared once symlinks are resolved) does not count as
    /// [`CloneWork::Worktree`], and every other check runs as
    /// [`Self::clone_work`] runs it. What erasing everything previews, since
    /// it removes some worktrees before it asks about the clones.
    ///
    /// The disregarded worktrees are only left out of the count: they stay
    /// registered and on disk. Changes nothing but the entries `git worktree
    /// prune` drops. Any git failure is an error.
    async fn clone_work_disregarding(
        &self,
        path: &str,
        disregarded: &[String],
    ) -> Result<Option<CloneWork>>;

    /// Whether the clone at `path` holds files git ignores (`git ls-files
    /// --others --ignored --exclude-standard --directory`): build output,
    /// dependencies, local settings — files removing the clone deletes with
    /// it although no check for work counts them. Changes nothing. Any git
    /// failure is an error.
    async fn has_ignored_files(&self, path: &str) -> Result<bool>;
}

#[async_trait]
impl GitWorktree for Box<dyn GitWorktree> {
    async fn repo_root(&self, path: &str) -> Result<Option<String>> {
        (**self).repo_root(path).await
    }

    async fn current_branch(&self, path: &str) -> Result<Option<String>> {
        (**self).current_branch(path).await
    }

    async fn default_branch(&self, repo_root: &str) -> Result<Option<String>> {
        (**self).default_branch(repo_root).await
    }

    async fn origin_url(&self, path: &str) -> Result<Option<String>> {
        (**self).origin_url(path).await
    }

    async fn fetch_remote_branches(&self, repo_root: &str) -> Result<RemoteBranches> {
        (**self).fetch_remote_branches(repo_root).await
    }

    async fn create_worktree(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
        start_point: WorktreeStartPoint,
    ) -> Result<()> {
        (**self)
            .create_worktree(repo_root, worktree_path, branch, start_point)
            .await
    }

    async fn worktree_path_for_branch(
        &self,
        repo_root: &str,
        branch: &str,
    ) -> Result<Option<String>> {
        (**self).worktree_path_for_branch(repo_root, branch).await
    }

    async fn has_branch(&self, repo_root: &str, branch: &str) -> Result<bool> {
        (**self).has_branch(repo_root, branch).await
    }

    async fn add_worktree_checkout(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
    ) -> Result<()> {
        (**self)
            .add_worktree_checkout(repo_root, worktree_path, branch)
            .await
    }

    async fn restore_worktree_checkout(
        &self,
        repo_root: &str,
        worktree_path: &str,
        branch: &str,
    ) -> Result<()> {
        (**self)
            .restore_worktree_checkout(repo_root, worktree_path, branch)
            .await
    }

    async fn ensure_dir_trusted(&self, dir: &str) -> Result<()> {
        (**self).ensure_dir_trusted(dir).await
    }

    async fn is_dir_trusted(&self, dir: &str) -> Result<bool> {
        (**self).is_dir_trusted(dir).await
    }

    async fn record_dir_trust(&self, dir: &str) -> Result<()> {
        (**self).record_dir_trust(dir).await
    }

    async fn launch_commit(
        &self,
        repo_root: &str,
        start_point: &WorktreeStartPoint,
    ) -> Result<String> {
        (**self).launch_commit(repo_root, start_point).await
    }

    async fn head_commit(&self, dir: &str) -> Result<String> {
        (**self).head_commit(dir).await
    }

    async fn changed_paths(&self, repo_root: &str, from: &str, to: &str) -> Result<Vec<String>> {
        (**self).changed_paths(repo_root, from, to).await
    }

    async fn file_diff(&self, repo_root: &str, from: &str, to: &str, path: &str) -> Result<String> {
        (**self).file_diff(repo_root, from, to, path).await
    }

    async fn merge_base(&self, repo_root: &str, a: &str, b: &str) -> Result<Option<String>> {
        (**self).merge_base(repo_root, a, b).await
    }

    async fn remove_worktree(&self, repo_root: &str, path: &str) -> Result<WorktreeRemoval> {
        (**self).remove_worktree(repo_root, path).await
    }

    async fn delete_branch_if_merged(
        &self,
        repo_root: &str,
        branch: &str,
    ) -> Result<BranchDeletion> {
        (**self).delete_branch_if_merged(repo_root, branch).await
    }

    async fn is_branch_merged(&self, repo_root: &str, branch: &str) -> Result<Option<bool>> {
        (**self).is_branch_merged(repo_root, branch).await
    }

    async fn prune_worktrees(&self, repo_root: &str) -> Result<()> {
        (**self).prune_worktrees(repo_root).await
    }

    async fn forget_dir_trusted(&self, dir: &str) -> Result<()> {
        (**self).forget_dir_trusted(dir).await
    }

    async fn inspect_worktree(&self, path: &str) -> Result<Option<WorktreeInspection>> {
        (**self).inspect_worktree(path).await
    }

    async fn force_remove_worktree(&self, repo_root: &str, path: &str) -> Result<()> {
        (**self).force_remove_worktree(repo_root, path).await
    }

    async fn clone_work(&self, path: &str) -> Result<Option<CloneWork>> {
        (**self).clone_work(path).await
    }

    async fn clone_work_disregarding(
        &self,
        path: &str,
        disregarded: &[String],
    ) -> Result<Option<CloneWork>> {
        (**self).clone_work_disregarding(path, disregarded).await
    }
    async fn has_ignored_files(&self, path: &str) -> Result<bool> {
        (**self).has_ignored_files(path).await
    }
}
