//! Request body for `POST /board/board/discussions`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireCommentTargetRef;

/// Request body for `POST /board/board/discussions`: start a discussion on a
/// node, edge, lane or group of the board with its first comment. Unknown
/// fields are refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(rename = "StartDiscussionRequest")]
pub struct WireStartDiscussionRequest {
    pub target: WireCommentTargetRef,
    pub body: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board_api::WireCommentTargetKind;

    #[test]
    fn the_target_names_its_kind_and_id() {
        let req: WireStartDiscussionRequest =
            serde_json::from_str(r#"{"target":{"kind":"edge","id":"e-1"},"body":"why\nthis?"}"#)
                .unwrap();
        assert_eq!(req.target.kind, WireCommentTargetKind::Edge);
        assert_eq!(req.target.id, "e-1");
        assert_eq!(req.body, "why\nthis?");
        assert!(serde_json::from_str::<WireStartDiscussionRequest>(
            r#"{"target":{"kind":"board","id":"b"},"body":"x"}"#
        )
        .is_err());
    }
}
