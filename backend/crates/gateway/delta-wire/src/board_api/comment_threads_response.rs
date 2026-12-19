//! Response for listing the comment threads of a board.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireCommentThreadEntry;

/// Response for `GET /board/board/threads`: the threads on the nodes and
/// edges the board has now, those awaiting the agent's reply first, then
/// each group the one written in most recently first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "CommentThreadsResponse")]
pub struct WireCommentThreadsResponse {
    pub threads: Vec<WireCommentThreadEntry>,
}
