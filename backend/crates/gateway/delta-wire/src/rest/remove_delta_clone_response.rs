//! Response for `DELETE /api/storage/delta-clones`.

use delta_usecase::DeltaCloneRemoval;
use serde::Serialize;
use ts_rs::TS;

use super::storage_delta_clone::reason_and_detail;
use super::WireKeepReason;

/// Response for `DELETE /api/storage/delta-clones`: whether the clone was
/// removed, or why it stays. Every condition the list showed is checked
/// again right before the removal, so a clone that became used, or got
/// work, while the confirmation was open stays.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "RemoveDeltaCloneResponse")]
pub struct WireRemoveDeltaCloneResponse {
    /// Whether the clone is gone.
    pub removed: bool,
    /// Why it stays, when it does (the reasons of
    /// `StorageDeltaClone.removal_blocked_reason`); `null` when removed.
    pub kept_reason: Option<WireKeepReason>,
    /// The error, for `kept_reason: "failed"`; `null` otherwise.
    pub detail: Option<String>,
    /// For a removed clone, why its Claude Code trust entry could not be
    /// forgotten; `null` when it was, and when the clone stays.
    pub trust_entry_kept: Option<String>,
}

impl From<DeltaCloneRemoval> for WireRemoveDeltaCloneResponse {
    fn from(removal: DeltaCloneRemoval) -> Self {
        match removal {
            DeltaCloneRemoval::Removed { trust_entry_kept } => Self {
                removed: true,
                kept_reason: None,
                detail: None,
                trust_entry_kept,
            },
            DeltaCloneRemoval::Kept(reason) => {
                let (kept_reason, detail) = reason_and_detail(Some(reason));
                Self {
                    removed: false,
                    kept_reason,
                    detail,
                    trust_entry_kept: None,
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use delta_usecase::KeepReason;

    use super::*;

    #[test]
    fn a_kept_clone_says_why_and_a_removed_one_says_so() {
        let kept = WireRemoveDeltaCloneResponse::from(DeltaCloneRemoval::Kept(
            KeepReason::InUseByAnotherSession,
        ));
        let removed = WireRemoveDeltaCloneResponse::from(DeltaCloneRemoval::Removed {
            trust_entry_kept: None,
        });

        assert_eq!(
            serde_json::to_value(kept).unwrap(),
            serde_json::json!({
                "removed": false,
                "kept_reason": "in_use_by_another_session",
                "detail": null,
                "trust_entry_kept": null,
            })
        );
        assert_eq!(
            serde_json::to_value(removed).unwrap(),
            serde_json::json!({
                "removed": true,
                "kept_reason": null,
                "detail": null,
                "trust_entry_kept": null,
            })
        );
    }
}
