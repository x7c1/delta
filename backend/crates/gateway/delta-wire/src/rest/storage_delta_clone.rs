//! One clone in the response for `GET /api/storage/delta-clones`.

use delta_usecase::{DeltaHomeClone, KeepReason};
use serde::Serialize;
use ts_rs::TS;

use super::WireKeepReason;

/// One of Delta's clones under its home: whether Settings → Storage can
/// remove it now, and what erasing everything would do to it. Its size comes
/// separately, from `GET /api/storage/delta-clones/sizes`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "StorageDeltaClone")]
pub struct WireStorageDeltaClone {
    /// The clone's path, `<home>/repos/<owner>/<repo>` resolved: what
    /// `DELETE /api/storage/delta-clones` names it by.
    pub path: String,
    /// The repository it is of, `<owner>/<repo>`.
    pub repository: String,
    /// Why removing it now would keep it — a listed session uses it
    /// (`in_use_by_another_session`), a worktree is made from it
    /// (`worktree_left`), it holds work (`dirty`, `unpushed_commits`,
    /// `stash`), or checking it failed (`failed`); `null` when it can be
    /// removed.
    pub removal_blocked_reason: Option<WireKeepReason>,
    /// The error, for `removal_blocked_reason: "failed"`; `null` otherwise.
    pub removal_blocked_detail: Option<String>,
    /// Whether it holds files git ignores, which removing it deletes too.
    pub has_ignored_files: bool,
    /// Why erasing everything would keep the clone (it holds work once the
    /// erase removed the clean worktrees, or checking it failed); `null` when
    /// erasing would remove it.
    pub erase_kept_reason: Option<WireKeepReason>,
    /// The error, for `erase_kept_reason: "failed"`; `null` otherwise.
    pub erase_detail: Option<String>,
}

impl From<DeltaHomeClone> for WireStorageDeltaClone {
    fn from(clone: DeltaHomeClone) -> Self {
        let (removal_blocked_reason, removal_blocked_detail) =
            reason_and_detail(clone.removal_blocked);
        let (erase_kept_reason, erase_detail) = reason_and_detail(clone.erase_kept);
        Self {
            path: clone.path,
            repository: clone.repository,
            removal_blocked_reason,
            removal_blocked_detail,
            has_ignored_files: clone.has_ignored_files,
            erase_kept_reason,
            erase_detail,
        }
    }
}

/// `reason` on the wire, with the error of a failed check beside it.
pub(super) fn reason_and_detail(
    reason: Option<KeepReason>,
) -> (Option<WireKeepReason>, Option<String>) {
    let wire = reason.as_ref().map(WireKeepReason::from);
    let detail = match reason {
        Some(KeepReason::Failed(error)) => Some(error),
        _ => None,
    };
    (wire, detail)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_clone_serializes_with_both_of_its_reasons() {
        let clone = DeltaHomeClone {
            path: "/h/repos/x7c1/delta".into(),
            repository: "x7c1/delta".into(),
            removal_blocked: Some(KeepReason::Failed("git missing".into())),
            has_ignored_files: true,
            erase_kept: Some(KeepReason::Dirty),
        };

        let value = serde_json::to_value(WireStorageDeltaClone::from(clone)).unwrap();

        assert_eq!(
            value,
            serde_json::json!({
                "path": "/h/repos/x7c1/delta",
                "repository": "x7c1/delta",
                "removal_blocked_reason": "failed",
                "removal_blocked_detail": "git missing",
                "has_ignored_files": true,
                "erase_kept_reason": "dirty",
                "erase_detail": null,
            })
        );
    }
}
