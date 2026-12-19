//! A comment thread read with all its comments.

use delta_model::{CommentAuthor, CommentTarget, CommentThreadId};

use super::StoredComment;

/// A comment thread with all its comments, oldest first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommentThreadRead {
    pub id: CommentThreadId,
    pub target: CommentTarget,
    /// When it was started, as ISO-8601 UTC text.
    pub started_at: String,
    /// Its comments, oldest first; at least one.
    pub comments: Vec<StoredComment>,
}

impl CommentThreadRead {
    /// Whether the thread awaits the agent's reply: its newest comment is a
    /// person's.
    pub fn awaits_reply(&self) -> bool {
        self.comments
            .last()
            .is_some_and(|comment| comment.author == CommentAuthor::Person)
    }
}
