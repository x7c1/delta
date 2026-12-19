//! A comment thread as a listing of a board's threads names it.

use delta_model::{CommentAuthor, CommentTarget, CommentThreadId};

/// A comment thread without its comments: what it is about, how many
/// comments it has, who wrote last and when, and whether the person has read
/// it.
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
}

impl CommentThreadSummary {
    /// Whether the thread awaits the agent's reply: its newest comment is a
    /// person's.
    pub fn awaits_reply(&self) -> bool {
        self.last_author == CommentAuthor::Person
    }
}
