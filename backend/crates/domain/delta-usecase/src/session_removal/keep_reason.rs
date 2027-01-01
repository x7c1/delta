//! Why a removal left a piece of disk state in place.

use std::fmt;

/// Why a [`DiskItem`] was kept when its session was removed, when erasing
/// everything met it as a leftover under the worktree base or as one of
/// Delta's clones, or why one of Delta's clones cannot be removed from
/// Settings → Storage.
///
/// [`DiskItem`]: crate::DiskItem
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeepReason {
    /// The worktree has modified or untracked files, so git refused to remove
    /// it; or Delta's clone has uncommitted changes (`git status --porcelain`,
    /// untracked files included, is not empty).
    Dirty,
    /// The branch is not merged into its upstream (or `HEAD`), so git refused
    /// to delete it.
    Unmerged,
    /// The branch is not one Delta created for the session (the session was
    /// started on an existing branch, a pull request's for example), so it is
    /// the user's, never Delta's to delete.
    NotCreatedByDelta,
    /// The branch is still checked out in the worktree that was kept.
    WorktreeKept,
    /// Another session Delta still lists works in the same directory, or
    /// (for Delta's clone) a listed session has it as its repository or
    /// working directory, or waits for Delta to clone its repository.
    InUseByAnotherSession,
    /// Delta's clone has commits on no remote
    /// (`git rev-list --branches --not --remotes` is not empty). A branch
    /// whose pull request was squash-merged and whose remote branch was
    /// deleted reads this way too.
    UnpushedCommits,
    /// Delta's clone has a stash (`git stash list` is not empty).
    Stash,
    /// A worktree other than the clone itself is still made from Delta's clone
    /// (`git worktree list`, after a prune).
    WorktreeLeft,
    /// The directory is under the worktree base but git no longer knows it as
    /// a worktree, so nothing can say it holds no work.
    NotRegistered,
    /// The operation failed for a reason other than git's refusal (the
    /// repository is gone, `git` is missing, the config file is unreadable).
    /// Carries the error message.
    Failed(String),
}

impl fmt::Display for KeepReason {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Dirty => f.write_str("it has modified or untracked files"),
            Self::Unmerged => f.write_str("it is not merged"),
            Self::NotCreatedByDelta => f.write_str("Delta did not create it"),
            Self::WorktreeKept => f.write_str("its worktree was kept"),
            Self::InUseByAnotherSession => f.write_str("another session works in it"),
            Self::UnpushedCommits => f.write_str("it has commits not pushed to any remote"),
            Self::Stash => f.write_str("it has a stash"),
            Self::WorktreeLeft => f.write_str("a worktree still uses it"),
            Self::NotRegistered => f.write_str("git does not know it as a worktree"),
            Self::Failed(error) => write!(f, "removing it failed: {error}"),
        }
    }
}
