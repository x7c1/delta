//! The identifier of a lane.

use crate::newtype::string_newtype;

string_newtype! {
    /// The identifier of a lane, unique among the lanes of its board.
    LaneId
}
