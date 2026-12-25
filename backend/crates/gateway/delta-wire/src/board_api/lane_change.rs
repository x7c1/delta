//! What a recorded node change did to the node's lane.

use delta_model::LaneChange;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireLaneMention;

/// What a node change did to the node's lane, tagged by `change`. In `moved`,
/// `null` stands for no lane.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "change", rename_all = "kebab-case")]
#[ts(rename = "LaneChange")]
pub enum WireLaneChange {
    Kept,
    Moved {
        from: Option<WireLaneMention>,
        to: Option<WireLaneMention>,
    },
}

impl From<&LaneChange> for WireLaneChange {
    fn from(lane: &LaneChange) -> Self {
        match lane {
            LaneChange::Kept => WireLaneChange::Kept,
            LaneChange::Moved { from, to } => WireLaneChange::Moved {
                from: from.as_ref().map(WireLaneMention::from),
                to: to.as_ref().map(WireLaneMention::from),
            },
        }
    }
}
