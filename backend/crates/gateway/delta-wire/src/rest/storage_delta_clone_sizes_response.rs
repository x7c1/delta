//! Response for `GET /api/storage/delta-clones/sizes`.

use serde::Serialize;
use ts_rs::TS;

use super::WireStorageDeltaCloneSize;

/// Response for `GET /api/storage/delta-clones/sizes`: the size on disk of
/// every clone under Delta's home, sorted by path. Apart from the list
/// because it walks every file, which takes a while for a large clone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "StorageDeltaCloneSizesResponse")]
pub struct WireStorageDeltaCloneSizesResponse {
    pub sizes: Vec<WireStorageDeltaCloneSize>,
}
