//! A node as a description of an operation names it.

use super::NodeId;

/// A node as an [`OpDescription`](super::OpDescription) names it: its id and
/// its label at the time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NodeMention {
    pub id: NodeId,
    pub label: String,
}
