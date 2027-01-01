//! Request body for `POST /api/sessions/{id}/board/discussions`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireCommentTargetRef, WireStartDiscussionRequest};

/// Request body for `POST /api/sessions/{id}/board/discussions`: a person
/// starts a discussion, as [`WireStartDiscussionRequest`] does for the agent,
/// from the conversation thread open in the browser. Unknown fields are
/// refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(rename = "SessionStartDiscussionRequest")]
pub struct WireSessionStartDiscussionRequest {
    pub target: WireCommentTargetRef,
    pub body: String,
    /// The conversation thread of the session the comment was written from,
    /// which the notice telling the agent is sent to. Omitted, the notice
    /// goes to the session's main thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub conversation_thread_id: Option<i64>,
}

impl WireSessionStartDiscussionRequest {
    /// The comment, as the agent's request carries it, and the conversation
    /// thread it was written from.
    pub fn split(self) -> (WireStartDiscussionRequest, Option<i64>) {
        (
            WireStartDiscussionRequest {
                target: self.target,
                body: self.body,
            },
            self.conversation_thread_id,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_conversation_thread_is_optional() {
        let req: WireSessionStartDiscussionRequest = serde_json::from_str(
            r#"{"target":{"kind":"node","id":"n-1"},"body":"why?","conversation_thread_id":7}"#,
        )
        .unwrap();
        assert_eq!(req.conversation_thread_id, Some(7));
        let req: WireSessionStartDiscussionRequest =
            serde_json::from_str(r#"{"target":{"kind":"node","id":"n-1"},"body":"why?"}"#).unwrap();
        assert_eq!(req.conversation_thread_id, None);
        assert!(serde_json::from_str::<WireSessionStartDiscussionRequest>(
            r#"{"target":{"kind":"node","id":"n-1"},"body":"why?","thread_id":7}"#
        )
        .is_err());
    }
}
