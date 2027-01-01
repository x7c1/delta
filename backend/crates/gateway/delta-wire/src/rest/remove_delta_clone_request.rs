//! Request body for `DELETE /api/storage/delta-clones`.

use serde::Deserialize;
use ts_rs::TS;

/// Request body for `DELETE /api/storage/delta-clones`: remove one of
/// Delta's clones under its home.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[ts(rename = "RemoveDeltaCloneRequest")]
pub struct WireRemoveDeltaCloneRequest {
    /// The clone, spelled exactly as `GET /api/storage/delta-clones` lists
    /// it. Any other path is refused.
    pub path: String,
}
