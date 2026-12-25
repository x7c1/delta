//! What one operation did, as the board API reports it.

use delta_model::Applied;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What one operation of a batch did, internally tagged by `kind`, in the
/// order of the batch: the id a lane, node or edge was added with (given or
/// minted), the nodes a lane removal left in no lane, the edges a node removal
/// took with it, and the board whose title a `set-board` changed.
///
/// Wire twin of the domain [`Applied`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "kebab-case")]
#[ts(rename = "BoardApplied")]
pub enum WireBoardApplied {
    LaneAdded { id: String },
    LaneSet { id: String },
    LaneRemoved { id: String, nodes: Vec<String> },
    NodeAdded { id: String },
    NodeSet { id: String },
    NodeRemoved { id: String, edges: Vec<String> },
    EdgeAdded { id: String },
    EdgeSet { id: String },
    EdgeRemoved { id: String },
    BoardSet { id: String },
}

impl From<&Applied> for WireBoardApplied {
    fn from(applied: &Applied) -> Self {
        match applied {
            Applied::LaneAdded { id } => WireBoardApplied::LaneAdded { id: id.0.clone() },
            Applied::LaneSet { id } => WireBoardApplied::LaneSet { id: id.0.clone() },
            Applied::LaneRemoved { id, nodes } => WireBoardApplied::LaneRemoved {
                id: id.0.clone(),
                nodes: nodes.iter().map(|node| node.0.clone()).collect(),
            },
            Applied::NodeAdded { id } => WireBoardApplied::NodeAdded { id: id.0.clone() },
            Applied::NodeSet { id } => WireBoardApplied::NodeSet { id: id.0.clone() },
            Applied::NodeRemoved { id, edges } => WireBoardApplied::NodeRemoved {
                id: id.0.clone(),
                edges: edges.iter().map(|edge| edge.0.clone()).collect(),
            },
            Applied::EdgeAdded { id } => WireBoardApplied::EdgeAdded { id: id.0.clone() },
            Applied::EdgeSet { id } => WireBoardApplied::EdgeSet { id: id.0.clone() },
            Applied::EdgeRemoved { id } => WireBoardApplied::EdgeRemoved { id: id.0.clone() },
            Applied::BoardSet { id } => WireBoardApplied::BoardSet { id: id.0.clone() },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_lane_removal_serializes_with_the_nodes_it_left() {
        let applied = Applied::LaneRemoved {
            id: "shop".into(),
            nodes: vec!["a".into(), "b".into()],
        };
        assert_eq!(
            serde_json::to_value(WireBoardApplied::from(&applied)).unwrap(),
            serde_json::json!({ "kind": "lane-removed", "id": "shop", "nodes": ["a", "b"] }),
        );
    }

    #[test]
    fn a_node_removal_serializes_with_the_edges_it_took() {
        let applied = Applied::NodeRemoved {
            id: "a".into(),
            edges: vec!["e-1".into(), "e-2".into()],
        };
        assert_eq!(
            serde_json::to_value(WireBoardApplied::from(&applied)).unwrap(),
            serde_json::json!({ "kind": "node-removed", "id": "a", "edges": ["e-1", "e-2"] }),
        );
    }
}
