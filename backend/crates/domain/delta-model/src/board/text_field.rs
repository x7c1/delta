//! Which one-line text of a board a board error is about.

use std::fmt;

use super::{EdgeId, GroupId, LaneId, NodeId};

/// Which one-line text a [`BoardError::EmptyText`](super::BoardError::EmptyText) or
/// [`BoardError::LineBreak`](super::BoardError::LineBreak) is about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TextField {
    /// The board's title.
    Title,
    /// The label of the group with this id.
    GroupLabel(GroupId),
    /// The label of the lane with this id.
    LaneLabel(LaneId),
    /// The label of the node with this id.
    NodeLabel(NodeId),
    /// The label of the edge with this id.
    EdgeLabel(EdgeId),
}

impl fmt::Display for TextField {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TextField::Title => f.write_str("the board title"),
            TextField::GroupLabel(id) => write!(f, "the label of group {:?}", id.as_str()),
            TextField::LaneLabel(id) => write!(f, "the label of lane {:?}", id.as_str()),
            TextField::NodeLabel(id) => write!(f, "the label of node {:?}", id.as_str()),
            TextField::EdgeLabel(id) => write!(f, "the label of edge {:?}", id.as_str()),
        }
    }
}
