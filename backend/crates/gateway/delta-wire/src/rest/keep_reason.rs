//! Why removing a session kept a piece of disk state.

use delta_usecase::KeepReason;
use serde::Serialize;
use ts_rs::TS;

/// Why removing a session, or erasing everything, left a worktree, branch,
/// trust entry or clone in place — or why one of Delta's clones cannot be
/// removed from Settings → Storage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename = "KeepReason")]
pub enum WireKeepReason {
    /// The worktree has modified or untracked files; the clone has
    /// uncommitted changes.
    Dirty,
    /// The branch is not merged.
    Unmerged,
    /// The branch is not one Delta created for the session.
    NotCreatedByDelta,
    /// The branch is checked out in the worktree that was kept.
    WorktreeKept,
    /// Another listed session works in the worktree; a listed session uses
    /// the clone, or waits for it.
    InUseByAnotherSession,
    /// The clone has commits on no remote.
    UnpushedCommits,
    /// The clone has a stash.
    Stash,
    /// A worktree other than the clone itself is made from the clone.
    WorktreeLeft,
    /// Git does not know the directory as a worktree.
    NotRegistered,
    /// The operation failed; `detail` carries the error.
    Failed,
}

impl From<&KeepReason> for WireKeepReason {
    fn from(reason: &KeepReason) -> Self {
        match reason {
            KeepReason::Dirty => Self::Dirty,
            KeepReason::Unmerged => Self::Unmerged,
            KeepReason::NotCreatedByDelta => Self::NotCreatedByDelta,
            KeepReason::WorktreeKept => Self::WorktreeKept,
            KeepReason::InUseByAnotherSession => Self::InUseByAnotherSession,
            KeepReason::UnpushedCommits => Self::UnpushedCommits,
            KeepReason::Stash => Self::Stash,
            KeepReason::WorktreeLeft => Self::WorktreeLeft,
            KeepReason::NotRegistered => Self::NotRegistered,
            KeepReason::Failed(_) => Self::Failed,
        }
    }
}
