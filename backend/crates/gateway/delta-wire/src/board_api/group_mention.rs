//! A group as a recorded operation or a comment thread names it.

use delta_model::GroupMention;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A group as a recorded operation or a comment thread names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "GroupMention")]
pub struct WireGroupMention {
    pub id: String,
    pub label: String,
}

impl From<&GroupMention> for WireGroupMention {
    fn from(group: &GroupMention) -> Self {
        WireGroupMention {
            id: group.id.0.clone(),
            label: group.label.clone(),
        }
    }
}
