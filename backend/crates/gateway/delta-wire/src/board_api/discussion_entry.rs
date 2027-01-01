//! One discussion as the listing of a board's discussions names it.

use delta_model::CommentTargetMention;
use delta_usecase::DiscussionSummary;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireCommentAuthor, WireCommentTarget};

/// One discussion of a board, without its comments: what it is about, how many
/// comments it has, who wrote last and when, whether it awaits the agent's
/// reply (it is not resolved, and its newest comment is a person's), and
/// whether the person has it resolved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "DiscussionEntry")]
pub struct WireDiscussionEntry {
    pub id: String,
    pub target: WireCommentTarget,
    pub comments: u32,
    pub last_author: WireCommentAuthor,
    /// When the newest comment was written, ISO-8601 UTC.
    pub last_written_at: String,
    pub awaiting_reply: bool,
    pub resolved: bool,
}

impl WireDiscussionEntry {
    /// `discussion`, its target named as `target` (as the board has it now).
    pub fn of(discussion: &DiscussionSummary, target: &CommentTargetMention) -> Self {
        WireDiscussionEntry {
            id: discussion.id.as_str().to_owned(),
            target: target.into(),
            comments: discussion.comments,
            last_author: discussion.last_author.into(),
            last_written_at: discussion.last_written_at.clone(),
            awaiting_reply: discussion.awaits_reply(),
            resolved: discussion.resolved,
        }
    }
}
