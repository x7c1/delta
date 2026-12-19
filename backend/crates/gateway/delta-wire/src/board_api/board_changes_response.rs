//! Response for reading what changed on a board.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireBoardChange;

/// Response for `GET /board/board/changes`: the operations on the board
/// recorded after the session's cursor, oldest first. `truncated` is `true`
/// when older ones were left out: a session's first read of a board answers
/// only the newest ones.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardChangesResponse")]
pub struct WireBoardChangesResponse {
    pub changes: Vec<WireBoardChange>,
    pub truncated: bool,
}
