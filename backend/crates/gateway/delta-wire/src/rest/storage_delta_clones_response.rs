//! Response for `GET /api/storage/delta-clones`.

use serde::Serialize;
use ts_rs::TS;

use super::WireStorageDeltaClone;

/// Response for `GET /api/storage/delta-clones`: every clone under Delta's
/// home, sorted by path, with whether it can be removed now and what erasing
/// everything would do to it. Empty when Delta has no home or no clone there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "StorageDeltaClonesResponse")]
pub struct WireStorageDeltaClonesResponse {
    pub clones: Vec<WireStorageDeltaClone>,
}
