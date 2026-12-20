//! The board: a diagram of boxes (nodes) and arrows (edges) that the user and
//! the agent both edit.
//!
//! A board holds only meaning — which nodes exist and what connects to what.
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

mod id_kind;
pub use id_kind::IdKind;

mod id_mint;
pub use id_mint::IdMint;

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
mod tests;
#[cfg(test)]
mod tests_described;

/// A diagram of nodes and edges.
///
/// A valid board — what [`Board::new`] and [`Board::apply`] return, and what
/// [`Board::validate`] accepts — obeys these rules:
///
/// - Every id matches `[a-z0-9][a-z0-9-]*` and is at most
///   [`MAX_BOARD_ID_BYTES`] bytes long. Node ids are unique among nodes, edge
///   ids among edges.
/// - The title and every label are not empty after trimming and contain no
///   line break. A note may span lines. Text is stored as given, untrimmed.
/// - Every edge's `from` and `to` name an existing node. Self-loops and
///   several edges between the same pair of nodes are allowed.
///
/// `nodes` and `edges` keep insertion order. The board file is written in
/// that order, so a git diff of a board shows only the lines added and
/// removed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Board {
    pub id: BoardId,
    pub title: String,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

impl Board {
    /// An empty board, or an error when the id or the title breaks a rule.
    pub fn new(id: BoardId, title: String) -> Result<Board, BoardError> {
        let board = Board {
            id,
            title,
            nodes: Vec::new(),
            edges: Vec::new(),
        };
        board.validate()?;
        Ok(board)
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
