//! A column of a board.

use super::{GroupId, LaneId};

/// A column that holds nodes, such as everything one person or system does.
///
/// It holds no position: a lane's place, left to right, among the lanes in the
/// same group (or in none) is its place in
/// [`Board::lanes`](super::Board::lanes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lane {
    pub id: LaneId,
    /// The one-line text that heads the lane.
    pub label: String,
    /// The group the lane is directly in, if any.
    pub group: Option<GroupId>,
}
