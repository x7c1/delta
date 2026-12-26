//! A node of a board as the board API returns it.

use delta_model::Node;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A box on a board. `note` is `null` when the node has none, `lane`, the id of
/// the lane it belongs to, when it is in none, and `group`, the id of the group
/// it is directly in, when it is directly in none: a node in a lane has no
/// `group`, and the group around it is its lane's.
///
/// Wire twin of the domain [`Node`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardNode")]
pub struct WireBoardNode {
    pub id: String,
    pub label: String,
    pub note: Option<String>,
    pub lane: Option<String>,
    pub group: Option<String>,
}

impl From<&Node> for WireBoardNode {
    fn from(node: &Node) -> Self {
        WireBoardNode {
            id: node.id.as_str().to_owned(),
            label: node.label.clone(),
            note: node.note.clone(),
            lane: node.lane.as_ref().map(|lane| lane.as_str().to_owned()),
            group: node.group.as_ref().map(|group| group.0.clone()),
        }
    }
}
