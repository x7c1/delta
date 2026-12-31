//! A comment thread as a listing of a board's threads names it.

use delta_model::{CommentAuthor, CommentTarget, CommentThreadId};

/// A comment thread without its comments: what it is about, how many
/// comments it has, who wrote last and when, whether the person has read
/// it, and whether they resolved it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommentThreadSummary {
    pub id: CommentThreadId,
    pub target: CommentTarget,
    /// When it was started, as ISO-8601 UTC text.
    pub started_at: String,
    /// How many comments it has; at least one.
    pub comments: u32,
    /// Who wrote its newest comment.
    pub last_author: CommentAuthor,
    /// When its newest comment was written, as ISO-8601 UTC text.
    pub last_written_at: String,
    /// Whether it holds a comment by the agent that the person has not read:
    /// one newer than the last time they marked the thread read or wrote in
    /// it.
    pub unread_by_person: bool,
    /// Whether the person resolved it: put away without being deleted, until
    /// they reopen it or the agent writes in it.
    pub resolved: bool,
}

impl CommentThreadSummary {
    /// Whether the thread awaits the agent's reply: it is not resolved, and
    /// its newest comment is a person's.
    pub fn awaits_reply(&self) -> bool {
        !self.resolved && self.last_author == CommentAuthor::Person
    }
}
