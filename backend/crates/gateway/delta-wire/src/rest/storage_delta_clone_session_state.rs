//! Where a session that keeps one of Delta's clones stands, in the response
//! for `GET /api/storage/delta-clones`.

use delta_usecase::DeltaHomeCloneSessionState;
use serde::Serialize;
use ts_rs::TS;

/// Where a session that uses one of Delta's clones stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename = "StorageDeltaCloneSessionState")]
pub enum WireStorageDeltaCloneSessionState {
    /// It has a live pane, or its launch is in flight.
    Open,
    /// It has no live pane; it still keeps the clone, since it can be
    /// resumed there.
    Closed,
    /// It waits for Delta to clone the repository, or for its launch to start
    /// in the clone just made.
    Waiting,
}

impl From<DeltaHomeCloneSessionState> for WireStorageDeltaCloneSessionState {
    fn from(state: DeltaHomeCloneSessionState) -> Self {
        match state {
            DeltaHomeCloneSessionState::Open => Self::Open,
            DeltaHomeCloneSessionState::Closed => Self::Closed,
            DeltaHomeCloneSessionState::Waiting => Self::Waiting,
        }
    }
}
