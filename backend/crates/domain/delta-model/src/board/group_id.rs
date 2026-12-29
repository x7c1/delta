//! The identifier of a group.

use crate::newtype::string_newtype;

string_newtype! {
    /// The identifier of a group, unique among the groups of its board.
    GroupId
}
