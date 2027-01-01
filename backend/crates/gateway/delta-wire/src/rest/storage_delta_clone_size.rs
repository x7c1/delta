//! One clone's size in the response for `GET /api/storage/delta-clones/sizes`.

use delta_usecase::DeltaCloneSize;
use serde::Serialize;
use ts_rs::TS;

/// The size on disk of one of Delta's clones.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "StorageDeltaCloneSize")]
pub struct WireStorageDeltaCloneSize {
    /// The clone's path, as `GET /api/storage/delta-clones` lists it.
    pub path: String,
    /// The bytes of the files in it (symlinks not followed); `null` when
    /// they could not be counted.
    pub bytes: Option<u64>,
    /// Why the size could not be read; `null` when it was.
    pub error: Option<String>,
}

impl From<DeltaCloneSize> for WireStorageDeltaCloneSize {
    fn from(size: DeltaCloneSize) -> Self {
        let (bytes, error) = match size.bytes {
            Ok(bytes) => (Some(bytes), None),
            Err(error) => (None, Some(error)),
        };
        Self {
            path: size.path,
            bytes,
            error,
        }
    }
}
