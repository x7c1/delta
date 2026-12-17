//! The query naming a board.

use serde::Deserialize;

/// `?path=<board path>`, naming the board a request reads or changes.
#[derive(Debug, Deserialize)]
pub(crate) struct BoardQuery {
    pub(super) path: String,
}
