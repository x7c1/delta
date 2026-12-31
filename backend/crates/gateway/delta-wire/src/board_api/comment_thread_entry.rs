//! One comment thread as the listing of a board's threads names it.

use delta_model::CommentTargetMention;
use delta_usecase::CommentThreadSummary;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireCommentAuthor, WireCommentTarget};

/// One thread of a board, without its comments: what it is about, how many
/// comments it has, who wrote last and when, whether it awaits the agent's
/// reply (it is not resolved, and its newest comment is a person's), and
/// whether the person has it resolved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "CommentThreadEntry")]
pub struct WireCommentThreadEntry {
    pub id: String,
    pub target: WireCommentTarget,
    pub comments: u32,
    pub last_author: WireCommentAuthor,
    /// When the newest comment was written, ISO-8601 UTC.
    pub last_written_at: String,
    pub awaiting_reply: bool,
    pub resolved: bool,
}

impl WireCommentThreadEntry {
    /// `thread`, its target named as `target` (as the board has it now).
    pub fn of(thread: &CommentThreadSummary, target: &CommentTargetMention) -> Self {
        WireCommentThreadEntry {
            id: thread.id.as_str().to_owned(),
            target: target.into(),
            comments: thread.comments,
            last_author: thread.last_author.into(),
            last_written_at: thread.last_written_at.clone(),
            awaiting_reply: thread.awaits_reply(),
            resolved: thread.resolved,
        }
    }
}
