//! The board: a diagram of boxes (nodes) and arrows (edges) that the user and
//! the agent both edit.
//!
//! A board holds only meaning — which nodes exist, what connects to what,
//! which lane (column) a node belongs to, and which group (named container)
//! holds a node, a lane or another group.
//! It holds no coordinates: Delta decides where things go on screen. A board
//! lives as a file in the user's repository (its format belongs to the
//! `board-file` gateway crate), so it can be reopened in a later session.
//!
//! The rules a valid board obeys are listed on [`Board`].

mod applied;
pub use applied::Applied;

mod apply;

mod board_error;
pub use board_error::BoardError;

mod board_id;
pub use board_id::BoardId;

mod board_index;
pub use board_index::BoardIndex;

mod board_op;
pub use board_op::BoardOp;

mod edge;
pub use edge::Edge;

mod edge_id;
pub use edge_id::EdgeId;

mod edge_mention;
pub use edge_mention::EdgeMention;

mod group;
pub use group::Group;

mod group_change;
pub use group_change::GroupChange;

mod group_id;
pub use group_id::GroupId;

mod group_member;
pub use group_member::GroupMember;

mod group_mention;
pub use group_mention::GroupMention;

mod id_kind;
pub use id_kind::IdKind;

mod id_mint;
pub use id_mint::IdMint;

mod lane;
pub use lane::Lane;

mod lane_change;
pub use lane_change::LaneChange;

mod lane_id;
pub use lane_id::LaneId;

mod lane_mention;
pub use lane_mention::LaneMention;

mod lane_move;
pub use lane_move::LaneMove;

mod node;
pub use node::Node;

mod node_id;
pub use node_id::NodeId;

mod node_mention;
pub use node_mention::NodeMention;

mod note_change;
pub use note_change::NoteChange;

mod op_description;
pub use op_description::OpDescription;

mod text_field;
pub use text_field::TextField;

mod validate;
pub use validate::MAX_BOARD_ID_BYTES;

#[cfg(test)]
mod testing;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_described;
#[cfg(test)]
mod tests_groups;
#[cfg(test)]
mod tests_lanes;
#[cfg(test)]
mod tests_lanes_in_groups;

/// A diagram of nodes and edges, its nodes optionally in lanes and in groups.
///
/// A valid board — what [`Board::new`] and [`Board::apply`] return, and what
/// [`Board::validate`] accepts — obeys these rules:
///
/// - Every id matches `[a-z0-9][a-z0-9-]*` and is at most
///   [`MAX_BOARD_ID_BYTES`] bytes long. Group ids are unique among groups,
///   lane ids among lanes, node ids among nodes, edge ids among edges.
/// - The title and every label are not empty after trimming and contain no
///   line break. A note may span lines. Text is stored as given, untrimmed.
/// - A node's `lane`, when it has one, names an existing lane, and the `group`
///   of a node, a lane or a group an existing group.
/// - A node has a `lane` or a `group`, never both.
/// - No group is in itself, directly or through other groups. Groups nest to
///   any depth otherwise.
/// - Every edge's `from` and `to` name an existing node. Self-loops and
///   several edges between the same pair of nodes are allowed.
///
/// Groups with the same `group`, or with none, are siblings, in the order
/// `groups` has them; the order between groups that are not siblings means
/// nothing, so a group may come before the one it is in. Lanes with the same
/// `group`, or with none, are siblings and stand, left to right, in the order `lanes` has them; the order between lanes that are
/// not siblings means nothing. Both lists may be empty, and so may a group.
/// `nodes` and `edges` keep insertion order. The board file is written in
/// that order, so a git diff of a board shows only the lines added and
/// removed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Board {
    pub id: BoardId,
    pub title: String,
    pub groups: Vec<Group>,
    pub lanes: Vec<Lane>,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

impl Board {
    /// An empty board, or an error when the id or the title breaks a rule.
    pub fn new(id: BoardId, title: String) -> Result<Board, BoardError> {
        let board = Board {
            id,
            title,
            groups: Vec::new(),
            lanes: Vec::new(),
            nodes: Vec::new(),
            edges: Vec::new(),
        };
        board.validate()?;
        Ok(board)
    }

    /// The group with this id, if any.
    pub fn group(&self, id: &GroupId) -> Option<&Group> {
        self.groups.iter().find(|group| &group.id == id)
    }

    /// The lane with this id, if any.
    pub fn lane(&self, id: &LaneId) -> Option<&Lane> {
        self.lanes.iter().find(|lane| &lane.id == id)
    }

    /// The node with this id, if any.
    pub fn node(&self, id: &NodeId) -> Option<&Node> {
        self.nodes.iter().find(|node| &node.id == id)
    }

    /// The edge with this id, if any.
    pub fn edge(&self, id: &EdgeId) -> Option<&Edge> {
        self.edges.iter().find(|edge| &edge.id == id)
    }
}
