//! Response for the browser's listing of the comment threads of a board.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireSessionCommentThreadEntry;

/// Response for `GET /api/sessions/{id}/board/threads`: the threads as
/// `GET /board/board/threads` lists them, in the same order, each with
/// whether the person has an agent's comment in it to read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "SessionCommentThreadsResponse")]
pub struct WireSessionCommentThreadsResponse {
    pub threads: Vec<WireSessionCommentThreadEntry>,
}
