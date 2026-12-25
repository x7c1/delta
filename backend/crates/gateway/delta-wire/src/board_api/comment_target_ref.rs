//! The node, edge or lane a thread is to be started on, as a request names it.

use delta_model::CommentTarget;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Which kind of thing a comment thread is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename = "CommentTargetKind")]
pub enum WireCommentTargetKind {
    Node,
    Edge,
    Lane,
}

/// The node, edge or lane a thread is to be started on: its kind and its id.
/// Unknown fields are refused.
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
        }
    }
}
