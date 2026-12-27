//! Response for listing the comment threads of a board.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireCommentThreadEntry;

/// Response for `GET /board/board/threads`: the threads on the nodes,
/// edges, lanes and groups the board has now. Those awaiting the agent's reply
/// come before the rest; both parts are in the order of their threads' last
/// comments, newest first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "CommentThreadsResponse")]
pub struct WireCommentThreadsResponse {
    pub threads: Vec<WireCommentThreadEntry>,
}
