//! What a recorded change did to the group something is directly in.

use delta_model::GroupChange;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireGroupMention;

/// What a change of a node, a lane or a group did to the group it is directly
/// in, tagged by `change`. In `moved`, `null` stands for no group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "change", rename_all = "kebab-case")]
#[ts(rename = "GroupChange")]
pub enum WireGroupChange {
    Kept,
    Moved {
        from: Option<WireGroupMention>,
        to: Option<WireGroupMention>,
    },
}

impl From<&GroupChange> for WireGroupChange {
    fn from(group: &GroupChange) -> Self {
        match group {
            GroupChange::Kept => WireGroupChange::Kept,
            GroupChange::Moved { from, to } => WireGroupChange::Moved {
                from: from.as_ref().map(WireGroupMention::from),
                to: to.as_ref().map(WireGroupMention::from),
            },
        }
    }
}
