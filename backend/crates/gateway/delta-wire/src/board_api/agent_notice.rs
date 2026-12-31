//! Whether the agent was told of a comment a person wrote.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Whether the agent was told of a comment a person wrote: Delta sends the
/// session a short prompt naming the board, through the same queue the
/// composer's sends wait in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "status", rename_all = "snake_case")]
#[ts(rename = "AgentNotice")]
pub enum WireAgentNotice {
    /// The prompt was sent, or waits in the queue for the agent's turn to end.
    Sent,
    /// The same prompt already waits in the queue, not yet typed, so no
    /// second one was added: it announces this comment too.
    AlreadyWaiting,
    /// The prompt was not sent — the session's agent cannot read board
    /// comments (a Codex session), the session cannot be resumed, or its
    /// agent cannot reach Delta. The comment is kept all the same.
    NotSent {
        /// Why: the agent that cannot read board comments, or the server's
        /// error.
        reason: String,
    },
}
