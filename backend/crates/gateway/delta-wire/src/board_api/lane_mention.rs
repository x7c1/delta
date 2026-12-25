//! A lane as a recorded operation or a comment thread names it.

use delta_model::LaneMention;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A lane as a recorded operation or a comment thread names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "LaneMention")]
pub struct WireLaneMention {
    pub id: String,
    pub label: String,
}

impl From<&LaneMention> for WireLaneMention {
    fn from(lane: &LaneMention) -> Self {
        WireLaneMention {
            id: lane.id.0.clone(),
            label: lane.label.clone(),
        }
    }
}
