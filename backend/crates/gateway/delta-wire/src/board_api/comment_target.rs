//! What a comment thread is about, as the board has it now.

use delta_model::CommentTargetMention;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireEdgeMention, WireGroupMention, WireLaneMention, WireNodeMention};

/// What a comment thread is about, internally tagged by `kind`: the node,
/// the lane or the group with its label, or the edge with its ends and its label, as the
/// board has them now. Wire twin of the domain [`CommentTargetMention`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(rename = "CommentTarget")]
pub enum WireCommentTarget {
    Node { node: WireNodeMention },
    Edge { edge: WireEdgeMention },
    Lane { lane: WireLaneMention },
    Group { group: WireGroupMention },
}

impl From<&CommentTargetMention> for WireCommentTarget {
    fn from(target: &CommentTargetMention) -> Self {
        match target {
            CommentTargetMention::Node(node) => WireCommentTarget::Node { node: node.into() },
            CommentTargetMention::Edge(edge) => WireCommentTarget::Edge { edge: edge.into() },
            CommentTargetMention::Lane(lane) => WireCommentTarget::Lane { lane: lane.into() },
            CommentTargetMention::Group(group) => WireCommentTarget::Group {
                group: group.into(),
            },
        }
    }
}
