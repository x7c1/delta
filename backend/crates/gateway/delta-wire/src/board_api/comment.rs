//! One comment of a discussion on a board.

use delta_usecase::StoredComment;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireCommentAuthor;

/// One comment of a discussion: who wrote it, when, and its text, which may
/// span lines.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "Comment")]
pub struct WireComment {
    pub author: WireCommentAuthor,
    /// When it was written, ISO-8601 UTC.
    pub written_at: String,
    pub body: String,
}

impl From<&StoredComment> for WireComment {
    fn from(comment: &StoredComment) -> Self {
        WireComment {
            author: comment.author.into(),
            written_at: comment.written_at.clone(),
            body: comment.body.clone(),
        }
    }
}
