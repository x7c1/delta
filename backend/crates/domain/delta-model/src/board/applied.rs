//! What one operation did to a board.

use super::{BoardId, EdgeId, GroupId, LaneId, NodeId};

/// What one [`BoardOp`](super::BoardOp) did, in the order of the batch, so a caller can tell
/// the agent which ids were minted and what a removal took with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Applied {
    /// A group was added with this id (given or minted).
    GroupAdded { id: GroupId },
    /// A group was changed.
    GroupSet { id: GroupId },
    /// A group was removed; the nodes, lanes and groups listed (each in board
    /// order) were directly in it and are in `group` now, or in none when
    /// `None`.
    GroupRemoved {
        id: GroupId,
        nodes: Vec<NodeId>,
        lanes: Vec<LaneId>,
        groups: Vec<GroupId>,
        group: Option<GroupId>,
    },
    /// A lane was added with this id (given or minted).
    LaneAdded { id: LaneId },
    /// A lane was changed.
    LaneSet { id: LaneId },
    /// A lane was removed; the nodes listed (in board order) were in it and
    /// are directly in `group` now, the group the lane was in, or in no
    /// container when `None`.
    LaneRemoved {
        id: LaneId,
        nodes: Vec<NodeId>,
        group: Option<GroupId>,
    },
    /// A node was added with this id (given or minted).
    NodeAdded { id: NodeId },
    /// A node was changed.
    NodeSet { id: NodeId },
    /// A node was removed, together with the edges listed (in board order).
    NodeRemoved { id: NodeId, edges: Vec<EdgeId> },
    /// An edge was added with this minted id.
    EdgeAdded { id: EdgeId },
    /// An edge was changed.
    EdgeSet { id: EdgeId },
    /// An edge was removed.
    EdgeRemoved { id: EdgeId },
    /// The board itself (its title) was changed.
    BoardSet { id: BoardId },
}
