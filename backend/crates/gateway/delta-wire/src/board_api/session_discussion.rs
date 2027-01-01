//! What a person's comment, written through the browser, is answered with.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireAgentNotice, WireDiscussion};

/// The discussion a person started or replied to through the browser, as
/// reading it answers it, and whether the agent was told of the comment.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "SessionDiscussion")]
pub struct WireSessionDiscussion {
    #[serde(flatten)]
    pub discussion: WireDiscussion,
    pub agent_notice: WireAgentNotice,
}
