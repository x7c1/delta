//! What names the group it is directly in.

use std::fmt;

use super::{GroupId, LaneId, NodeId};

/// Which node, lane or group a
/// [`BoardError::DanglingGroup`](super::BoardError::DanglingGroup) is about.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GroupMember {
    Node(NodeId),
    Lane(LaneId),
    Group(GroupId),
}

impl fmt::Display for GroupMember {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            GroupMember::Node(id) => write!(f, "node {:?}", id.as_str()),
            GroupMember::Lane(id) => write!(f, "lane {:?}", id.as_str()),
            GroupMember::Group(id) => write!(f, "group {:?}", id.as_str()),
        }
    }
}
