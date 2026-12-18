//! An edge as a recorded operation on a board names it.

use delta_model::EdgeMention;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::WireNodeMention;

/// An edge as a recorded operation names it: its ends with their labels.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "EdgeMention")]
pub struct WireEdgeMention {
    pub id: String,
    pub from: WireNodeMention,
    pub to: WireNodeMention,
    pub label: Option<String>,
}

impl From<&EdgeMention> for WireEdgeMention {
    fn from(edge: &EdgeMention) -> Self {
        WireEdgeMention {
            id: edge.id.0.clone(),
            from: (&edge.from).into(),
            to: (&edge.to).into(),
            label: edge.label.clone(),
        }
    }
}
