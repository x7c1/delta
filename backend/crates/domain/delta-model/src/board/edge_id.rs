//! The identifier of an edge.

use crate::newtype::string_newtype;

string_newtype! {
    /// The identifier of an edge, unique among the edges of its board.
    EdgeId
}
