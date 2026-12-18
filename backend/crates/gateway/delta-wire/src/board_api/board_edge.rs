//! An edge of a board as the board API returns it.

use delta_model::Edge;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// An arrow from the node `from` to the node `to`. `label` is `null` when the
/// arrow has none.
///
/// Wire twin of the domain [`Edge`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardEdge")]
pub struct WireBoardEdge {
    pub id: String,
    pub from: String,
    pub to: String,
    pub label: Option<String>,
}

impl From<&Edge> for WireBoardEdge {
    fn from(edge: &Edge) -> Self {
        WireBoardEdge {
            id: edge.id.as_str().to_owned(),
            from: edge.from.as_str().to_owned(),
            to: edge.to.as_str().to_owned(),
            label: edge.label.clone(),
        }
    }
}
