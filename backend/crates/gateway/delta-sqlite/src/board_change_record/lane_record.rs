//! The stored form of a [`LaneMention`].

use delta_model::LaneMention;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct LaneRecord {
    id: String,
    label: String,
}

impl From<&LaneMention> for LaneRecord {
    fn from(lane: &LaneMention) -> Self {
        LaneRecord {
            id: lane.id.0.clone(),
            label: lane.label.clone(),
        }
    }
}

impl From<LaneRecord> for LaneMention {
    fn from(record: LaneRecord) -> Self {
        LaneMention {
            id: record.id.into(),
            label: record.label,
        }
    }
}
