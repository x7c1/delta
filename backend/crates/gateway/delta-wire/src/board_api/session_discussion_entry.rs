//! One discussion as the browser's listing of a board's discussions names it.

use delta_model::CommentTargetMention;
use delta_usecase::DiscussionSummary;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireDiscussionEntry;

/// One discussion of a board as the agent's listing names it, and whether it
/// holds a comment by the agent that the person has not read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "SessionDiscussionEntry")]
pub struct WireSessionDiscussionEntry {
    #[serde(flatten)]
    pub entry: WireDiscussionEntry,
    pub unread: bool,
}

impl WireSessionDiscussionEntry {
    /// `discussion`, its target named as `target` (as the board has it now).
    pub fn of(discussion: &DiscussionSummary, target: &CommentTargetMention) -> Self {
        WireSessionDiscussionEntry {
            entry: WireDiscussionEntry::of(discussion, target),
            unread: discussion.unread_by_person,
        }
    }
}
