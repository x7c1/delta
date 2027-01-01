//! Response for `DELETE /api/sessions/{id}`.

use delta_usecase::{SessionId, SessionRemoval};
use serde::Serialize;
use ts_rs::TS;

use super::{WireDiskItemKind, WireKeptItem, WireRemovedItem};

/// Response for `DELETE /api/sessions/{id}`: what removing the session did to
/// the worktree, branch and trust entries Delta created for it. The
/// repository it worked from, Delta's own clone included, is never touched,
/// so neither list names a clone.
///
/// Both lists are empty for a session that ran in the user's own directory or
/// in a clone itself.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "RemoveSessionResponse")]
pub struct WireRemoveSessionResponse {
    /// What was removed, in the order it was removed.
    pub removed: Vec<WireRemovedItem>,
    /// What was kept, and why; each item carries the removed session's id.
    pub kept: Vec<WireKeptItem>,
}

impl WireRemoveSessionResponse {
    /// The response for removing session `id`, which did `removal`.
    pub fn new(id: &SessionId, removal: SessionRemoval) -> Self {
        Self {
            removed: removal
                .removed
                .into_iter()
                .map(|item| {
                    let (kind, target) = WireDiskItemKind::split(item);
                    WireRemovedItem { kind, target }
                })
                .collect(),
            kept: removal
                .kept
                .into_iter()
                .map(|kept| WireKeptItem::new(Some(id.as_str().to_owned()), kept))
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use delta_usecase::{DiskItem, KeepReason, KeptItem};

    use super::*;

    #[test]
    fn a_removal_serializes_its_removed_and_kept_items() {
        let removal = SessionRemoval {
            removed: vec![
                DiskItem::Worktree("/w/a".into()),
                DiskItem::Branch("delta-a".into()),
            ],
            kept: vec![KeptItem {
                item: DiskItem::TrustEntry("/w/a".into()),
                reason: KeepReason::Failed("config unreadable".into()),
            }],
        };

        let value = serde_json::to_value(WireRemoveSessionResponse::new(
            &SessionId::from("a"),
            removal,
        ))
        .unwrap();

        assert_eq!(
            value,
            serde_json::json!({
                "removed": [
                    { "kind": "worktree", "target": "/w/a" },
                    { "kind": "branch", "target": "delta-a" },
                ],
                "kept": [{
                    "session_id": "a",
                    "kind": "trust_entry",
                    "target": "/w/a",
                    "reason": "failed",
                    "detail": "config unreadable",
                }],
            })
        );
    }
}
