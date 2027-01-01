//! Request body for `POST /board/board/discussions/{id}/comments`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Request body for `POST /board/board/discussions/{id}/comments`: a reply
/// added to the end of the discussion. Unknown fields are refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(rename = "CommentRequest")]
pub struct WireCommentRequest {
    pub body: String,
}
