//! One of Delta's clones under its home, as Settings → Storage lists it.

use crate::delta_home_clone_session::DeltaHomeCloneSession;
use crate::session_removal::KeepReason;

/// One of Delta's clones under its home (`<home>/repos/<owner>/<repo>`): what
/// Settings → Storage lists, with whether it can be removed from there now
/// and what erasing everything would do to it. Its size on disk is read
/// separately ([`DeltaCloneSize`](crate::DeltaCloneSize)), so a large clone
/// does not hold the list back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeltaHomeClone {
    /// The clone's resolved path: what a removal names it by.
    pub path: String,
    /// The repository it is of, `<owner>/<repo>`, as its directories under
    /// `repos/` name it.
    pub repository: String,
    /// Why removing it now would keep it — a listed session uses it, it
    /// holds work, or checking it failed — or `None` when it can be removed.
    pub removal_blocked: Option<KeepReason>,
    /// The sessions that use it — those with it as their `repo_root` or
    /// `cwd` and those waiting for it, most recently active first across
    /// them all: exactly the ones the in-use check found, so it is non-empty
    /// exactly when `removal_blocked` is
    /// [`KeepReason::InUseByAnotherSession`]. Empty when no session uses it,
    /// and when that check failed.
    pub sessions: Vec<DeltaHomeCloneSession>,
    /// Whether it holds files git ignores, which a removal deletes with it.
    /// `false` when git could not be asked (logged).
    pub has_ignored_files: bool,
    /// Why erasing everything would keep it — it holds work once the erase
    /// has removed the clean worktrees, or checking it failed — or `None`
    /// when erasing would remove it. Sessions do not count: the erase
    /// removes them first.
    pub erase_kept: Option<KeepReason>,
}
