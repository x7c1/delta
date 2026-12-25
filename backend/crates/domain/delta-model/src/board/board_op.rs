//! One change to a board.

use super::{EdgeId, LaneId, NodeId};

/// One change to a board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BoardOp {
    /// Adds a lane in front of the lane `before`, or at the right end when
    /// `None`. With no `id`, one is minted as `l-<token>`; a given `id` that
    /// already exists is an error.
    AddLane {
        id: Option<LaneId>,
        label: String,
        before: Option<LaneId>,
    },
    /// Changes the label and/or the place of a lane. `before: Some(Some(_))`
    /// moves it in front of that lane (naming the lane itself leaves it where
    /// it is), `Some(None)` to the right end; `None` leaves either field as
    /// it is.
    SetLane {
        id: LaneId,
        label: Option<String>,
        before: Option<Option<LaneId>>,
    },
    /// Removes a lane. Its nodes stay on the board, in no lane.
    RemoveLane { id: LaneId },
    /// Appends a node, in `lane` when given, which must be on the board. With
    /// no `id`, one is minted as `n-<token>`; a given `id` that already
    /// exists is an error.
    AddNode {
        id: Option<NodeId>,
        label: String,
        note: Option<String>,
        lane: Option<LaneId>,
    },
    /// Changes the label, the note and/or the lane of a node. `note:
    /// Some(None)` clears the note and `lane: Some(None)` takes the node out
    /// of its lane; `None` leaves a field as it is.
    SetNode {
        id: NodeId,
        label: Option<String>,
        note: Option<Option<String>>,
        lane: Option<Option<LaneId>>,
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
