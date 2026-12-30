//! Response for `GET /board/boards`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireBoardEntry;

/// Response for `GET /board/boards`: the board files under the session's
/// working directory, sorted by path.
///
/// `truncated` is `true` when the walk stopped at its cap on directory entries
/// before it had seen the whole tree, so `boards` may miss some files.
///
/// `version` is a digest of everything else the listing says (each entry and
/// `truncated`), so it changes exactly when the listing does: a board added,
/// renamed, removed, retitled or turned unreadable. The browser's listing
/// also sends it as the `ETag`, and answers `304` to a request whose
/// `If-None-Match` names it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardListResponse")]
pub struct WireBoardListResponse {
    pub boards: Vec<WireBoardEntry>,
    pub truncated: bool,
    pub version: String,
}
