//! One clone in the response for `GET /api/storage/delta-clones`.

use delta_usecase::{DeltaHomeClone, KeepReason};
use serde::Serialize;
use ts_rs::TS;

use super::{WireKeepReason, WireStorageDeltaCloneSession};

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
    /// The sessions that use it — those with it as their `repo_root` or
    /// `cwd` and those waiting for it, most recently active first across
    /// them all: exactly the ones that make `removal_blocked_reason`
    /// `in_use_by_another_session`, so the list is non-empty exactly then.
    pub sessions: Vec<WireStorageDeltaCloneSession>,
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
            sessions: clone
                .sessions
                .into_iter()
                .map(WireStorageDeltaCloneSession::from)
                .collect(),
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
    use delta_usecase::{DeltaHomeCloneSession, DeltaHomeCloneSessionState};

    #[test]
    fn a_clone_serializes_with_both_of_its_reasons() {
        let clone = DeltaHomeClone {
            path: "/h/repos/x7c1/delta".into(),
            repository: "x7c1/delta".into(),
            removal_blocked: Some(KeepReason::Failed("git missing".into())),
            sessions: Vec::new(),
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
                "sessions": [],
                "has_ignored_files": true,
                "erase_kept_reason": "dirty",
                "erase_detail": null,
            })
        );
    }

    #[test]
    fn a_clone_in_use_serializes_the_sessions_that_use_it() {
        let session = |id: &str, state| DeltaHomeCloneSession {
            id: id.into(),
            title: Some(format!("{id} title")),
            branch_at_launch: None,
            state,
        };
        let clone = DeltaHomeClone {
            path: "/h/repos/x7c1/delta".into(),
            repository: "x7c1/delta".into(),
            removal_blocked: Some(KeepReason::InUseByAnotherSession),
            sessions: vec![
                session("a", DeltaHomeCloneSessionState::Open),
                session("b", DeltaHomeCloneSessionState::Closed),
                session("c", DeltaHomeCloneSessionState::Waiting),
            ],
            has_ignored_files: false,
            erase_kept: None,
        };

        let value = serde_json::to_value(WireStorageDeltaClone::from(clone)).unwrap();

        assert_eq!(value["removal_blocked_reason"], "in_use_by_another_session");
        assert_eq!(
            value["sessions"],
            serde_json::json!([
                { "id": "a", "title": "a title", "branch_at_launch": null, "state": "open" },
                { "id": "b", "title": "b title", "branch_at_launch": null, "state": "closed" },
                { "id": "c", "title": "c title", "branch_at_launch": null, "state": "waiting" },
            ])
        );
    }
}
