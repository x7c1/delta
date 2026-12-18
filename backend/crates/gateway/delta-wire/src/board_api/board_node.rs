//! A node of a board as the board API returns it.

use delta_model::Node;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A box on a board. `note` is `null` when the node has none.
///
/// Wire twin of the domain [`Node`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardNode")]
pub struct WireBoardNode {
    pub id: String,
    pub label: String,
    pub note: Option<String>,
}

impl From<&Node> for WireBoardNode {
    fn from(node: &Node) -> Self {
        WireBoardNode {
            id: node.id.as_str().to_owned(),
            label: node.label.clone(),
            note: node.note.clone(),
        }
    }
}
