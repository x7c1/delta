//! Why a board, or an operation on it, breaks a rule.

use std::fmt;

use super::{EdgeId, IdKind, LaneId, NodeId, TextField};

/// A rule of the board broken, by a board read from somewhere or by an
/// operation applied to one.
#[derive(Debug, Clone)]
pub enum BoardError {
    /// An id does not match `[a-z0-9][a-z0-9-]*` or is longer than
    /// [`super::MAX_BOARD_ID_BYTES`] bytes. Also raised when an [`super::IdMint`]
    /// returns a token that does not make a valid id.
    InvalidId { kind: IdKind, id: String },
    /// Two lanes share an id.
    DuplicateLane { id: LaneId },
    /// Two nodes share an id.
    DuplicateNode { id: NodeId },
    /// Two edges share an id.
    DuplicateEdge { id: EdgeId },
    /// A title or label is empty after trimming.
    EmptyText { field: TextField },
    /// A title or label contains a line break.
    LineBreak { field: TextField },
    /// An edge in the board names a node the board does not have.
    DanglingEdge { edge: EdgeId, node: NodeId },
    /// A node in the board names a lane the board does not have.
    DanglingLane { node: NodeId, lane: LaneId },
    /// An operation names a lane the board does not have.
    UnknownLane { id: LaneId },
    /// An operation names a node the board does not have.
    UnknownNode { id: NodeId },
    /// An operation names an edge the board does not have.
    UnknownEdge { id: EdgeId },
    /// Every token the [`super::IdMint`] returned made an id the board
    /// already has.
    MintExhausted { kind: IdKind, attempts: usize },
    /// The operation at `index` of a batch passed to [`super::Board::apply`]
    /// failed for `cause`; the board was left unchanged. `cause` is never
    /// itself an `InOperation`.
    InOperation {
        index: usize,
        cause: Box<BoardError>,
    },
}

impl fmt::Display for BoardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BoardError::InvalidId { kind, id } => write!(
                f,
                "invalid {kind} id {id:?}: an id is lowercase letters, digits and \
                 hyphens, starts with a letter or digit, and is at most {} bytes",
                super::MAX_BOARD_ID_BYTES
            ),
            BoardError::DuplicateLane { id } => {
                write!(f, "lane id {:?} is used twice", id.as_str())
            }
            BoardError::DuplicateNode { id } => {
                write!(f, "node id {:?} is used twice", id.as_str())
            }
            BoardError::DuplicateEdge { id } => {
                write!(f, "edge id {:?} is used twice", id.as_str())
            }
            BoardError::EmptyText { field } => write!(f, "{field} is empty"),
            BoardError::LineBreak { field } => write!(f, "{field} contains a line break"),
            BoardError::DanglingEdge { edge, node } => {
                write!(
                    f,
                    "edge {:?} names node {:?}, which does not exist",
                    edge.as_str(),
                    node.as_str()
                )
            }
            BoardError::DanglingLane { node, lane } => {
                write!(
                    f,
                    "node {:?} names lane {:?}, which does not exist",
                    node.as_str(),
                    lane.as_str()
                )
            }
            BoardError::UnknownLane { id } => write!(f, "no lane has id {:?}", id.as_str()),
            BoardError::UnknownNode { id } => write!(f, "no node has id {:?}", id.as_str()),
            BoardError::UnknownEdge { id } => write!(f, "no edge has id {:?}", id.as_str()),
            BoardError::MintExhausted { kind, attempts } => write!(
                f,
                "no free {kind} id after {attempts} attempts: every minted id was taken"
            ),
            BoardError::InOperation { index, cause } => write!(f, "operation {index}: {cause}"),
        }
    }
}

impl std::error::Error for BoardError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            BoardError::InOperation { cause, .. } => Some(cause.as_ref()),
            _ => None,
        }
    }
}
