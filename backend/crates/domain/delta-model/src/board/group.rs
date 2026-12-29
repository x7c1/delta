//! A named container on a board.

use super::GroupId;

/// A named container that holds nodes, lanes and other groups, such as a
/// network or a module.
///
/// It does not list what it holds: a node, a lane or a group names the group
/// it is directly in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Group {
    pub id: GroupId,
    /// The one-line text that names the group.
    pub label: String,
    /// The group this one is directly in, if any.
    pub group: Option<GroupId>,
}
