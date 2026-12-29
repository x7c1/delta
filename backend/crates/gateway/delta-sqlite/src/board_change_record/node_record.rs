//! The stored form of a [`NodeMention`].

use delta_model::NodeMention;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct NodeRecord {
    id: String,
    label: String,
}

impl From<&NodeMention> for NodeRecord {
    fn from(node: &NodeMention) -> Self {
        NodeRecord {
            id: node.id.0.clone(),
            label: node.label.clone(),
        }
    }
}

impl From<NodeRecord> for NodeMention {
    fn from(record: NodeRecord) -> Self {
        NodeMention {
            id: record.id.into(),
            label: record.label,
        }
    }
}
