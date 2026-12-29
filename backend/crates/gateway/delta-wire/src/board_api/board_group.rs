//! A group of a board as the board API returns it.

use delta_model::Group;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A named container on a board. `group` is the id of the group it is directly
/// in, `null` when it is in none; what a group holds names it the same way.
///
/// Wire twin of the domain [`Group`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardGroup")]
pub struct WireBoardGroup {
    pub id: String,
    pub label: String,
    pub group: Option<String>,
}

impl From<&Group> for WireBoardGroup {
    fn from(group: &Group) -> Self {
        WireBoardGroup {
            id: group.id.0.clone(),
            label: group.label.clone(),
            group: group.group.as_ref().map(|outer| outer.0.clone()),
        }
    }
}
