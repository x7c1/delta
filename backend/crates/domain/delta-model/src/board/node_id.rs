//! The identifier of a node.

use crate::newtype::string_newtype;

string_newtype! {
    /// The identifier of a node, unique among the nodes of its board.
    NodeId
}
