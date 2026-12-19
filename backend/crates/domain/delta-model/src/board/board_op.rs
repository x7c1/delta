//! One change to a board.

use super::{EdgeId, NodeId};

/// One change to a board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BoardOp {
    /// Appends a node. With no `id`, one is minted as `n-<token>`; a given
    /// `id` that already exists is an error.
    AddNode {
        id: Option<NodeId>,
        label: String,
        note: Option<String>,
    },
    /// Changes the label and/or the note of a node. `note: Some(None)` clears
    /// the note; `None` leaves either field as it is.
    SetNode {
        id: NodeId,
        label: Option<String>,
        note: Option<Option<String>>,
    },
    /// Removes a node and every edge that touches it.
    RemoveNode { id: NodeId },
    /// Appends an edge. With no `id`, one is minted as `e-<token>`; a given
    /// `id` that already exists is an error.
    AddEdge {
        id: Option<EdgeId>,
        from: NodeId,
        to: NodeId,
        label: Option<String>,
    },
    /// Replaces the label of an edge; `None` clears it.
    SetEdge { id: EdgeId, label: Option<String> },
    /// Removes an edge.
    RemoveEdge { id: EdgeId },
}
