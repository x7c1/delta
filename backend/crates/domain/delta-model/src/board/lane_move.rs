//! What changing a lane did to its place.

use super::LaneMention;

/// What a [`BoardOp::SetLane`](super::BoardOp::SetLane) did to the lane's
/// place among the lanes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LaneMove {
    /// The lane is where it was.
    Kept,
    /// The lane is now directly to the left of this one.
    Before(LaneMention),
    /// The lane is now the rightmost.
    ToRightEnd,
}
