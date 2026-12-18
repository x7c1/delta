//! What one read of a board's recorded changes answers.

use super::RecordedBoardChange;

/// The operations a read of a board's changes answers, oldest first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardChangesRead {
    pub changes: Vec<RecordedBoardChange>,
    /// Older operations were left out: a first read answers only the newest
    /// [`FIRST_READ_BOARD_CHANGES`](super::FIRST_READ_BOARD_CHANGES).
    pub truncated: bool,
}
