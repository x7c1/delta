//! The stored form of a [`LaneMove`].

use delta_model::LaneMove;
use serde::{Deserialize, Serialize};

use super::LaneRecord;

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "snake_case")]
pub(super) enum LaneMoveRecord {
    Kept,
    Before { lane: LaneRecord },
    ToRightEnd,
}

impl From<&LaneMove> for LaneMoveRecord {
    fn from(moved: &LaneMove) -> Self {
        match moved {
            LaneMove::Kept => LaneMoveRecord::Kept,
            LaneMove::Before(lane) => LaneMoveRecord::Before { lane: lane.into() },
            LaneMove::ToRightEnd => LaneMoveRecord::ToRightEnd,
        }
    }
}

impl From<LaneMoveRecord> for LaneMove {
    fn from(record: LaneMoveRecord) -> Self {
        match record {
            LaneMoveRecord::Kept => LaneMove::Kept,
            LaneMoveRecord::Before { lane } => LaneMove::Before(lane.into()),
            LaneMoveRecord::ToRightEnd => LaneMove::ToRightEnd,
        }
    }
}
