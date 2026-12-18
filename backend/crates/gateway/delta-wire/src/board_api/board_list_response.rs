//! Response for `GET /board/boards`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireBoardEntry;

/// Response for `GET /board/boards`: the board files under the session's
/// working directory, sorted by path.
///
/// `truncated` is `true` when the walk stopped at its cap on directory entries
/// before it had seen the whole tree, so `boards` may miss some files.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardListResponse")]
pub struct WireBoardListResponse {
    pub boards: Vec<WireBoardEntry>,
    pub truncated: bool,
}
