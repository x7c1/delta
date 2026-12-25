//! What a recorded lane change did to the lane's place.

use delta_model::LaneMove;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireLaneMention;

/// What a lane change did to the lane's place, tagged by `change`: it is where
/// it was, now directly to the left of `lane`, or now the rightmost.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "change", rename_all = "kebab-case")]
#[ts(rename = "LaneMove")]
pub enum WireLaneMove {
    Kept,
    Before { lane: WireLaneMention },
    ToRightEnd,
}

impl From<&LaneMove> for WireLaneMove {
    fn from(moved: &LaneMove) -> Self {
        match moved {
            LaneMove::Kept => WireLaneMove::Kept,
            LaneMove::Before(lane) => WireLaneMove::Before { lane: lane.into() },
            LaneMove::ToRightEnd => WireLaneMove::ToRightEnd,
        }
    }
}
