//! A box on a board.

use super::{LaneId, NodeId};

/// A box on a board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Node {
    pub id: NodeId,
    /// The one-line text shown in the box.
    pub label: String,
    /// Longer text about the node; may span lines.
    pub note: Option<String>,
    /// The lane the node belongs to, if any.
    pub lane: Option<LaneId>,
}
