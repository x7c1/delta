//! A node as a recorded operation on a board names it.

use delta_model::NodeMention;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// A node as a recorded operation names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "NodeMention")]
pub struct WireNodeMention {
    pub id: String,
    pub label: String,
}

impl From<&NodeMention> for WireNodeMention {
    fn from(node: &NodeMention) -> Self {
        WireNodeMention {
            id: node.id.0.clone(),
            label: node.label.clone(),
        }
    }
}
