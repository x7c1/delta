//! Response for the browser's listing of the discussions of a board.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireSessionDiscussionEntry;

/// Response for `GET /api/sessions/{id}/board/discussions`: the discussions as
/// `GET /board/board/discussions` lists them, in the same order, each with
/// whether the person has an agent's comment in it to read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "SessionDiscussionsResponse")]
pub struct WireSessionDiscussionsResponse {
    pub discussions: Vec<WireSessionDiscussionEntry>,
}
