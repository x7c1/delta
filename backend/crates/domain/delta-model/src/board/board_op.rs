//! One change to a board.

use super::{EdgeId, GroupId, LaneId, NodeId};

/// One change to a board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BoardOp {
    /// Adds a group, directly in `group` when given, which must be on the
    /// board, in front of the group `before`, or after its siblings when
    /// `None`. With no `id`, one is minted as `g-<token>`; a given `id` that
    /// already exists is an error.
    ///
    /// `before` must name a sibling of the group — a group directly in the
    /// same group, or in none when it is in none. The order of sibling groups
    /// is the order the groups have on the board.
    AddGroup {
        id: Option<GroupId>,
        label: String,
        before: Option<GroupId>,
        group: Option<GroupId>,
    },
    /// Changes the label of a group and/or the group it is directly in.
    /// `group: Some(None)` puts it in none; `None` leaves either field as it
    /// is. Putting a group in itself or in a group inside it is an error.
    SetGroup {
        id: GroupId,
        label: Option<String>,
        group: Option<Option<GroupId>>,
    },
    /// Removes a group. The nodes, lanes and groups directly in it move to
    /// the group it was in, or to none when it was in none; its lanes go to
    /// the right end of the lanes there, in the order they had.
    RemoveGroup { id: GroupId },
    /// Adds a lane, in `group` when given, in front of the lane `before`, or
    /// at the right end when `None`. With no `id`, one is minted as
    /// `l-<token>`; a given `id` that already exists is an error.
    ///
    /// `before` must name a sibling of the lane — a lane in the same group, or
    /// in none when it is in none — and the right end is that of its siblings,
    /// here and in [`BoardOp::SetLane`].
    AddLane {
        id: Option<LaneId>,
        label: String,
        before: Option<LaneId>,
        group: Option<GroupId>,
    },
    /// Changes the label, the place and/or the group of a lane. `before:
    /// Some(Some(_))` moves it in front of that lane, `Some(None)` to the
    /// right end; naming the lane itself is the same as leaving `before` out. `group:
    /// Some(None)` puts the lane in no group. `None` leaves a field as it is,
    /// except that a lane whose group changes goes to the right end of its new
    /// siblings when `before` names none of them.
    SetLane {
        id: LaneId,
        label: Option<String>,
        before: Option<Option<LaneId>>,
        group: Option<Option<GroupId>>,
    },
    /// Removes a lane. Its nodes stay on the board, in the group the lane was
    /// in, or in no container when it was in none.
    RemoveLane { id: LaneId },
    /// Appends a node, in `lane` or directly in `group` when given, which must
    /// be on the board; giving both is an error. With no `id`, one is minted
    /// as `n-<token>`; a given `id` that already exists is an error.
    AddNode {
        id: Option<NodeId>,
        label: String,
        note: Option<String>,
        lane: Option<LaneId>,
        group: Option<GroupId>,
    },
    /// Changes the label, the note and/or the container of a node. `note:
    /// Some(None)` clears the note; `None` leaves a field as it is.
    ///
    /// Putting the node in a `lane` takes it out of its group, and putting it
    /// in a `group` out of its lane; giving both is an error. `Some(None)`
    /// clears its own field only, so it does nothing to a node that is not in
    /// a container of that kind.
    SetNode {
        id: NodeId,
        label: Option<String>,
        note: Option<Option<String>>,
        lane: Option<Option<LaneId>>,
        group: Option<Option<GroupId>>,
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
