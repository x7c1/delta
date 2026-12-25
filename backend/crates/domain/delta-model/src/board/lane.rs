//! A column of a board.

use super::LaneId;

/// A column that groups nodes, such as everything one person or system does.
///
/// It holds no position: a lane's place, left to right, is its place in
/// [`Board::lanes`](super::Board::lanes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lane {
    pub id: LaneId,
    /// The one-line text that heads the lane.
    pub label: String,
}
