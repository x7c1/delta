//! A lane of a board as the board API returns it.

use delta_model::Lane;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A column of a board that nodes may belong to. `group` is the id of the group
/// it is directly in, `null` when it is in none.
///
/// Wire twin of the domain [`Lane`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardLane")]
pub struct WireBoardLane {
    pub id: String,
    pub label: String,
    pub group: Option<String>,
}

impl From<&Lane> for WireBoardLane {
    fn from(lane: &Lane) -> Self {
        WireBoardLane {
            id: lane.id.as_str().to_owned(),
            label: lane.label.clone(),
            group: lane.group.as_ref().map(|group| group.0.clone()),
        }
    }
}
