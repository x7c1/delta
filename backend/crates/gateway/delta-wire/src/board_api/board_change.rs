//! One recorded operation on a board, as `GET /board/board/changes` answers
//! it.

use delta_usecase::RecordedBoardChange;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireBoardChangeOp;
use crate::WireBoardChangeAuthor;

/// One operation applied to a board through Delta: who made it, when, and
/// what it did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardChange")]
pub struct WireBoardChange {
    pub author: WireBoardChangeAuthor,
    /// When it was recorded, ISO-8601 UTC.
    pub recorded_at: String,
    pub op: WireBoardChangeOp,
}

impl From<&RecordedBoardChange> for WireBoardChange {
    fn from(change: &RecordedBoardChange) -> Self {
        WireBoardChange {
            author: change.author.into(),
            recorded_at: change.recorded_at.clone(),
            op: (&change.op).into(),
        }
    }
}
