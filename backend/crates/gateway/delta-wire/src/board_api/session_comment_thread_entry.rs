//! One comment thread as the browser's listing of a board's threads names it.

use delta_model::CommentTargetMention;
use delta_usecase::CommentThreadSummary;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireCommentThreadEntry;

/// One thread of a board as the agent's listing names it, and whether it
/// holds a comment by the agent that the person has not read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "SessionCommentThreadEntry")]
pub struct WireSessionCommentThreadEntry {
    #[serde(flatten)]
    pub entry: WireCommentThreadEntry,
    pub unread: bool,
}

impl WireSessionCommentThreadEntry {
    /// `thread`, its target named as `target` (the board's node or edge now).
    pub fn of(thread: &CommentThreadSummary, target: &CommentTargetMention) -> Self {
        WireSessionCommentThreadEntry {
            entry: WireCommentThreadEntry::of(thread, target),
            unread: thread.unread_by_person,
        }
    }
}
