//! The stored form of a [`EdgeMention`].

use delta_model::EdgeMention;
use serde::{Deserialize, Serialize};

use super::NodeRecord;

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct EdgeRecord {
    id: String,
    from: NodeRecord,
    to: NodeRecord,
    label: Option<String>,
}

impl From<&EdgeMention> for EdgeRecord {
    fn from(edge: &EdgeMention) -> Self {
        EdgeRecord {
            id: edge.id.0.clone(),
            from: NodeRecord::from(&edge.from),
            to: NodeRecord::from(&edge.to),
            label: edge.label.clone(),
        }
    }
}

impl From<EdgeRecord> for EdgeMention {
    fn from(record: EdgeRecord) -> Self {
        EdgeMention {
            id: record.id.into(),
            from: record.from.into(),
            to: record.to.into(),
            label: record.label,
        }
    }
}
