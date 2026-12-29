//! The work git finds in one of Delta's clones.

/// What [`GitWorktree::clone_work`] found in a clone that keeps Delta from
/// removing it: the first of the checks that answered "work here".
///
/// A failure to ask (the clone is not a repository any more, `git` is
/// missing) is an error rather than a value, so a caller can tell "kept
/// because it holds work" from "could not even ask".
///
/// [`GitWorktree::clone_work`]: crate::ports::GitWorktree::clone_work
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloneWork {
    /// `git worktree list` names a worktree besides the clone itself, after a
    /// `git worktree prune`.
    Worktree,
    /// `git status --porcelain` (untracked files included) is not empty.
    Uncommitted,
    /// `git rev-list --branches --not --remotes` is not empty: some local
    /// branch has commits no remote-tracking branch has.
    UnpushedCommits,
    /// `git stash list` is not empty.
    Stash,
}
