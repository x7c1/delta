//! What a person's comment, written through the browser, is answered with.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireAgentNotice, WireCommentThread};

/// The thread a person started or replied to through the browser, as reading
/// it answers it, and whether the agent was told of the comment.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "SessionCommentThread")]
pub struct WireSessionCommentThread {
    #[serde(flatten)]
    pub thread: WireCommentThread,
    pub agent_notice: WireAgentNotice,
}
