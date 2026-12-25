//! What changing a node did to the lane it is in.

use super::LaneMention;

/// What a [`BoardOp::SetNode`](super::BoardOp::SetNode) did to the node's
/// lane.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LaneChange {
    /// The node is in the lane it was in, or still in none.
    Kept,
    /// The node went from one lane to another; `None` stands for no lane, and
    /// the two always differ.
    Moved {
        from: Option<LaneMention>,
        to: Option<LaneMention>,
    },
}
