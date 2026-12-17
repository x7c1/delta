//! An arrow on a board.

use super::{EdgeId, NodeId};

/// An arrow from one node to another (or to itself).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Edge {
    pub id: EdgeId,
    pub from: NodeId,
    pub to: NodeId,
    /// The one-line text shown on the arrow.
    pub label: Option<String>,
}
