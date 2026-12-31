//! A comment thread read with all its comments.

use delta_model::{CommentAuthor, CommentTarget, CommentThreadId, SessionId};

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
    /// Whether the person resolved it: put away without being deleted, until
    /// they reopen it or the agent writes in it.
    pub resolved: bool,
}

impl CommentThreadRead {
    /// Whether the thread awaits the agent's reply: it is not resolved, and
    /// its newest comment is a person's.
    pub fn awaits_reply(&self) -> bool {
        !self.resolved
            && self
                .comments
                .last()
                .is_some_and(|comment| comment.author == CommentAuthor::Person)
    }

    /// How many comments come before the newest one the agent of `session`
    /// wrote. That agent answered them having read them, so what it has yet
    /// to read follows its own comment, which tells it what is being answered.
    /// `0` when it has written none here: a thread another session's agent
    /// wrote in is new to it.
    pub fn comments_before_last_of_agent(&self, session: &SessionId) -> usize {
        self.comments
            .iter()
            .rposition(|comment| {
                comment.author == CommentAuthor::Agent && comment.session_id == *session
            })
            .unwrap_or(0)
    }
}
