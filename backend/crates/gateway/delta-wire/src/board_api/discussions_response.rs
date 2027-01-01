//! Response for listing the discussions of a board.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireDiscussionEntry;

/// Response for `GET /board/board/discussions`: the discussions on the nodes,
/// edges, lanes and groups the board has now. Those awaiting the agent's reply
/// come before the rest; both parts are in the order of their discussions' last
/// comments, newest first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "DiscussionsResponse")]
pub struct WireDiscussionsResponse {
    pub discussions: Vec<WireDiscussionEntry>,
}
