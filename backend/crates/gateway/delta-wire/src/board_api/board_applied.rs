//! What one operation did, as the board API reports it.

use delta_model::Applied;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What one operation of a batch did, internally tagged by `kind`, in the
/// order of the batch: the id a group, lane, node or edge was added with (given
/// or minted), what was directly in a removed group or lane with the `group` it
/// is in now (`null` for none), the edges a node removal took with it, and the
/// board whose title a `set-board` changed.
///
/// Wire twin of the domain [`Applied`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "kebab-case")]
#[ts(rename = "BoardApplied")]
pub enum WireBoardApplied {
    GroupAdded {
        id: String,
    },
    GroupSet {
        id: String,
    },
    GroupRemoved {
        id: String,
        nodes: Vec<String>,
        lanes: Vec<String>,
        groups: Vec<String>,
        group: Option<String>,
    },
    LaneAdded {
        id: String,
    },
    LaneSet {
        id: String,
    },
    LaneRemoved {
        id: String,
        nodes: Vec<String>,
        group: Option<String>,
    },
    NodeAdded {
        id: String,
    },
    NodeSet {
        id: String,
    },
    NodeRemoved {
        id: String,
        edges: Vec<String>,
    },
    EdgeAdded {
        id: String,
    },
    EdgeSet {
        id: String,
    },
    EdgeRemoved {
        id: String,
    },
    BoardSet {
        id: String,
    },
}

impl From<&Applied> for WireBoardApplied {
    fn from(applied: &Applied) -> Self {
        match applied {
            Applied::GroupAdded { id } => WireBoardApplied::GroupAdded { id: id.0.clone() },
            Applied::GroupSet { id } => WireBoardApplied::GroupSet { id: id.0.clone() },
            Applied::GroupRemoved {
                id,
                nodes,
                lanes,
                groups,
                group,
            } => WireBoardApplied::GroupRemoved {
                id: id.0.clone(),
                nodes: nodes.iter().map(|node| node.0.clone()).collect(),
                lanes: lanes.iter().map(|lane| lane.0.clone()).collect(),
                groups: groups.iter().map(|group| group.0.clone()).collect(),
                group: group.as_ref().map(|group| group.0.clone()),
            },
            Applied::LaneAdded { id } => WireBoardApplied::LaneAdded { id: id.0.clone() },
            Applied::LaneSet { id } => WireBoardApplied::LaneSet { id: id.0.clone() },
            Applied::LaneRemoved { id, nodes, group } => WireBoardApplied::LaneRemoved {
                id: id.0.clone(),
                nodes: nodes.iter().map(|node| node.0.clone()).collect(),
                group: group.as_ref().map(|group| group.0.clone()),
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
    fn a_group_removal_serializes_with_what_it_left_and_where() {
        let applied = Applied::GroupRemoved {
            id: "subnet".into(),
            nodes: vec!["a".into()],
            lanes: vec!["shop".into()],
            groups: vec!["rack".into()],
            group: Some("vpc".into()),
        };
        assert_eq!(
            serde_json::to_value(WireBoardApplied::from(&applied)).unwrap(),
            serde_json::json!({
                "kind": "group-removed",
                "id": "subnet",
                "nodes": ["a"],
                "lanes": ["shop"],
                "groups": ["rack"],
                "group": "vpc",
            }),
        );
    }

    #[test]
    fn a_lane_removal_serializes_with_the_nodes_it_left() {
        let applied = Applied::LaneRemoved {
            id: "shop".into(),
            nodes: vec!["a".into(), "b".into()],
            group: None,
        };
        assert_eq!(
            serde_json::to_value(WireBoardApplied::from(&applied)).unwrap(),
            serde_json::json!({
                "kind": "lane-removed",
                "id": "shop",
                "nodes": ["a", "b"],
                "group": null,
            }),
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
