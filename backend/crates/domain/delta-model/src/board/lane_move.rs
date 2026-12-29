//! What changing a lane did to its place.

use super::LaneMention;

/// What a [`BoardOp::SetLane`](super::BoardOp::SetLane) did to the lane's
/// place among its siblings: the lanes in the same group, or in none when it
/// is in none.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LaneMove {
    /// The lane is where it was, in the group it was in.
    Kept,
    /// The lane is now directly to the left of this one.
    Before(LaneMention),
    /// The lane is now the rightmost of its siblings.
    ToRightEnd,
}
