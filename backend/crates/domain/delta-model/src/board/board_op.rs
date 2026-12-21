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
    /// Moves the ends of an edge and/or changes its label, keeping its id.
    /// `from` and `to` name the node an end moves to, each a node on the
    /// board; `None` leaves that end. `label: Some(None)` clears the label;
    /// `None` leaves it as it is.
    SetEdge {
        id: EdgeId,
        from: Option<NodeId>,
        to: Option<NodeId>,
        label: Option<Option<String>>,
    },
    /// Removes an edge.
    RemoveEdge { id: EdgeId },
    /// Changes the board's title. The board's id, and the file it lives in,
    /// stay as they are.
    SetBoard { title: String },
}
