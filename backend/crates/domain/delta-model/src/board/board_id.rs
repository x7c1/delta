//! The identifier of a board.

use crate::newtype::string_newtype;

string_newtype! {
    /// The identifier of a board, unique among the boards of a repository.
    BoardId
}
