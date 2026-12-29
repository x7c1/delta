//! One clone in the response for `GET /api/storage/delta-clones`.

use delta_usecase::{DeltaHomeClone, KeepReason};
use serde::Serialize;
use ts_rs::TS;

use super::WireKeepReason;

/// One of Delta's clones under its home, as erasing everything would settle
/// it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "StorageDeltaClone")]
pub struct WireStorageDeltaClone {
    /// The clone's path, `<home>/repos/<owner>/<repo>` resolved, as the
    /// erase reports it.
    pub path: String,
    /// Why erasing would keep the clone (it holds work, or checking it
    /// failed); `null` when erasing would remove it.
    pub kept_reason: Option<WireKeepReason>,
    /// The error, for `kept_reason: "failed"`; `null` otherwise.
    pub detail: Option<String>,
}

impl From<DeltaHomeClone> for WireStorageDeltaClone {
    fn from(clone: DeltaHomeClone) -> Self {
        Self {
            path: clone.path,
            kept_reason: clone.kept.as_ref().map(WireKeepReason::from),
            detail: match clone.kept {
                Some(KeepReason::Failed(error)) => Some(error),
                _ => None,
            },
        }
    }
}
