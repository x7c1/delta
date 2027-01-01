//! The node, edge, lane or group a discussion is to be started on, as a request
//! names it.

use delta_model::CommentTarget;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireCommentTargetKind;

/// The node, edge, lane or group a discussion is to be started on: its kind and
/// its id. Unknown fields are refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(rename = "CommentTargetRef")]
pub struct WireCommentTargetRef {
    pub kind: WireCommentTargetKind,
    pub id: String,
}

impl From<WireCommentTargetRef> for CommentTarget {
    fn from(target: WireCommentTargetRef) -> Self {
        match target.kind {
            WireCommentTargetKind::Node => CommentTarget::Node(target.id.into()),
            WireCommentTargetKind::Edge => CommentTarget::Edge(target.id.into()),
            WireCommentTargetKind::Lane => CommentTarget::Lane(target.id.into()),
            WireCommentTargetKind::Group => CommentTarget::Group(target.id.into()),
        }
    }
}
