//! One comment of a discussion on a board, to be written and as read back.

use delta_model::{CommentAuthor, CommentBody, SessionId};

/// A comment to be written: who writes it, from which session, and its text.
#[derive(Debug, Clone, Copy)]
pub struct NewComment<'a> {
    pub author: CommentAuthor,
    pub session_id: &'a SessionId,
    pub body: &'a CommentBody,
}

/// A comment as read back from a discussion.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredComment {
    pub author: CommentAuthor,
    /// The session it was written from.
    pub session_id: SessionId,
    pub body: String,
    /// When it was written, as ISO-8601 UTC text.
    pub written_at: String,
}
