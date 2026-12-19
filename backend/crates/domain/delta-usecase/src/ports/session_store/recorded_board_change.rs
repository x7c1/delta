//! One recorded operation on a board.

use delta_model::{OpDescription, SessionId};

use crate::ports::BoardChangeAuthor;

/// One recorded operation on a board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordedBoardChange {
    /// When it was recorded, as ISO-8601 UTC text.
    pub recorded_at: String,
    /// The session the change was made for.
    pub session_id: SessionId,
    /// Who made it.
    pub author: BoardChangeAuthor,
    /// What it did.
    pub op: OpDescription,
}
