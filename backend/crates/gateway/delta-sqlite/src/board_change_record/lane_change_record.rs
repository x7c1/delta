//! The stored form of a [`LaneChange`].

use delta_model::{LaneChange, LaneMention};
use serde::{Deserialize, Serialize};

use super::LaneRecord;

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "snake_case")]
pub(super) enum LaneChangeRecord {
    #[default]
    Kept,
    Moved {
        from: Option<LaneRecord>,
        to: Option<LaneRecord>,
    },
}

impl From<&LaneChange> for LaneChangeRecord {
    fn from(lane: &LaneChange) -> Self {
        match lane {
            LaneChange::Kept => LaneChangeRecord::Kept,
            LaneChange::Moved { from, to } => LaneChangeRecord::Moved {
                from: from.as_ref().map(LaneRecord::from),
                to: to.as_ref().map(LaneRecord::from),
            },
        }
    }
}

impl From<LaneChangeRecord> for LaneChange {
    fn from(record: LaneChangeRecord) -> Self {
        match record {
            LaneChangeRecord::Kept => LaneChange::Kept,
            LaneChangeRecord::Moved { from, to } => LaneChange::Moved {
                from: from.map(LaneMention::from),
                to: to.map(LaneMention::from),
            },
        }
    }
}
