//! Request body for
//! `POST /api/sessions/{id}/board/discussions/{discussion_id}/comments`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireCommentRequest;

/// Request body for
/// `POST /api/sessions/{id}/board/discussions/{discussion_id}/comments`: a
/// person's reply, as [`WireCommentRequest`] is the agent's, from the
/// conversation thread open in the browser. Unknown fields are refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(rename = "SessionCommentRequest")]
pub struct WireSessionCommentRequest {
    pub body: String,
    /// The conversation thread of the session the reply was written from,
    /// which the notice telling the agent is sent to. Omitted, the notice
    /// goes to the session's main thread.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub conversation_thread_id: Option<i64>,
}

impl WireSessionCommentRequest {
    /// The reply, as the agent's request carries it, and the conversation
    /// thread it was written from.
    pub fn split(self) -> (WireCommentRequest, Option<i64>) {
        (
            WireCommentRequest { body: self.body },
            self.conversation_thread_id,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_conversation_thread_is_optional() {
        let req: WireSessionCommentRequest =
            serde_json::from_str(r#"{"body":"yes","conversation_thread_id":3}"#).unwrap();
        assert_eq!(
            req.split(),
            (
                WireCommentRequest {
                    body: "yes".to_owned()
                },
                Some(3)
            )
        );
        let req: WireSessionCommentRequest = serde_json::from_str(r#"{"body":"yes"}"#).unwrap();
        assert_eq!(req.conversation_thread_id, None);
    }
}
