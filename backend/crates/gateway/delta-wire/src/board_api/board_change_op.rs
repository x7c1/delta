//! What one recorded operation on a board did.

use delta_model::OpDescription;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{
    WireEdgeMention, WireGroupChange, WireGroupMention, WireLaneChange, WireLaneMention,
    WireLaneMove, WireNodeMention, WireNoteChange,
};

/// What one recorded operation did, internally tagged by `kind`, told with
/// the labels and notes as they stood when it ran, so that it reads without
/// the board. Wire twin of the domain [`OpDescription`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "kebab-case")]
#[ts(rename = "BoardChangeOp")]
pub enum WireBoardChangeOp {
    /// A group was added, directly in the group `outer` (`null` for none).
    GroupAdded {
        group: WireGroupMention,
        outer: Option<WireGroupMention>,
    },
    /// A group was changed: `group` has the label after the change,
    /// `renamed_from` the label before it when the label changed, and `outer`
    /// what became of the group it is directly in.
    GroupSet {
        group: WireGroupMention,
        renamed_from: Option<String>,
        outer: WireGroupChange,
    },
    /// A group was removed; `nodes`, `lanes` and `groups` were directly in it
    /// and are in the group `outer` now (`null` for none).
    GroupRemoved {
        group: WireGroupMention,
        nodes: Vec<WireNodeMention>,
        lanes: Vec<WireLaneMention>,
        groups: Vec<WireGroupMention>,
        outer: Option<WireGroupMention>,
    },
    /// A lane was added in this group, in front of `before` or at the right end
    /// of its siblings when `null`.
    LaneAdded {
        lane: WireLaneMention,
        before: Option<WireLaneMention>,
        group: Option<WireGroupMention>,
    },
    /// A lane was changed: `lane` has the label after the change,
    /// `renamed_from` the label before it when the label changed. When `group`
    /// changed, `moved` is the lane's place in the new group, never `kept`.
    LaneSet {
        lane: WireLaneMention,
        renamed_from: Option<String>,
        moved: WireLaneMove,
        group: WireGroupChange,
    },
    /// A lane was removed; `nodes` were in it and are directly in `group` now,
    /// the group it was in (`null` for none).
    LaneRemoved {
        lane: WireLaneMention,
        nodes: Vec<WireNodeMention>,
        group: Option<WireGroupMention>,
    },
    /// A node was added with this label and note, in this lane or directly in
    /// this group.
    NodeAdded {
        node: WireNodeMention,
        note: Option<String>,
        lane: Option<WireLaneMention>,
        group: Option<WireGroupMention>,
    },
    /// A node was changed: `node` has the label after the change,
    /// `renamed_from` the label before it when the label changed. A node that
    /// went between a lane and a group has moved in both `lane` and `group`.
    NodeSet {
        node: WireNodeMention,
        renamed_from: Option<String>,
        note: WireNoteChange,
        lane: WireLaneChange,
        group: WireGroupChange,
    },
    /// A node was removed, with the edges that went with it.
    NodeRemoved {
        node: WireNodeMention,
        edges: Vec<WireEdgeMention>,
    },
    /// An edge was added.
    EdgeAdded { edge: WireEdgeMention },
    /// An edge was changed: `edge` has its ends and label after the change,
    /// `old_label` the label before it (the same as `edge.label` when the
    /// label was left), and `old_from` / `old_to` the end before the change
    /// when that end moved (`null` when it stayed).
    EdgeSet {
        edge: WireEdgeMention,
        old_label: Option<String>,
        old_from: Option<WireNodeMention>,
        old_to: Option<WireNodeMention>,
    },
    /// An edge was removed.
    EdgeRemoved { edge: WireEdgeMention },
    /// The board's title was set to `title`; `renamed_from` has the title
    /// before it when it changed.
    BoardSet {
        title: String,
        renamed_from: Option<String>,
    },
}

impl From<&OpDescription> for WireBoardChangeOp {
    fn from(op: &OpDescription) -> Self {
        match op {
            OpDescription::GroupAdded { group, outer } => WireBoardChangeOp::GroupAdded {
                group: group.into(),
                outer: outer.as_ref().map(WireGroupMention::from),
            },
            OpDescription::GroupSet {
                group,
                renamed_from,
                outer,
            } => WireBoardChangeOp::GroupSet {
                group: group.into(),
                renamed_from: renamed_from.clone(),
                outer: outer.into(),
            },
            OpDescription::GroupRemoved {
                group,
                nodes,
                lanes,
                groups,
                outer,
            } => WireBoardChangeOp::GroupRemoved {
                group: group.into(),
                nodes: nodes.iter().map(WireNodeMention::from).collect(),
                lanes: lanes.iter().map(WireLaneMention::from).collect(),
                groups: groups.iter().map(WireGroupMention::from).collect(),
                outer: outer.as_ref().map(WireGroupMention::from),
            },
            OpDescription::LaneAdded {
                lane,
                before,
                group,
            } => WireBoardChangeOp::LaneAdded {
                lane: lane.into(),
                before: before.as_ref().map(WireLaneMention::from),
                group: group.as_ref().map(WireGroupMention::from),
            },
            OpDescription::LaneSet {
                lane,
                renamed_from,
                moved,
                group,
            } => WireBoardChangeOp::LaneSet {
                lane: lane.into(),
                renamed_from: renamed_from.clone(),
                moved: moved.into(),
                group: group.into(),
            },
            OpDescription::LaneRemoved { lane, nodes, group } => WireBoardChangeOp::LaneRemoved {
                lane: lane.into(),
                nodes: nodes.iter().map(WireNodeMention::from).collect(),
                group: group.as_ref().map(WireGroupMention::from),
            },
            OpDescription::NodeAdded {
                node,
                note,
                lane,
                group,
            } => WireBoardChangeOp::NodeAdded {
                node: node.into(),
                note: note.clone(),
                lane: lane.as_ref().map(WireLaneMention::from),
                group: group.as_ref().map(WireGroupMention::from),
            },
            OpDescription::NodeSet {
                node,
                renamed_from,
                note,
                lane,
                group,
            } => WireBoardChangeOp::NodeSet {
                node: node.into(),
                renamed_from: renamed_from.clone(),
                note: note.into(),
                lane: lane.into(),
                group: group.into(),
            },
            OpDescription::NodeRemoved { node, edges } => WireBoardChangeOp::NodeRemoved {
                node: node.into(),
                edges: edges.iter().map(WireEdgeMention::from).collect(),
            },
            OpDescription::EdgeAdded { edge } => WireBoardChangeOp::EdgeAdded { edge: edge.into() },
            OpDescription::EdgeSet {
                edge,
                old_label,
                old_from,
                old_to,
            } => WireBoardChangeOp::EdgeSet {
                edge: edge.into(),
                old_label: old_label.clone(),
                old_from: old_from.as_ref().map(WireNodeMention::from),
                old_to: old_to.as_ref().map(WireNodeMention::from),
            },
            OpDescription::EdgeRemoved { edge } => {
                WireBoardChangeOp::EdgeRemoved { edge: edge.into() }
            }
            OpDescription::BoardSet {
                title,
                renamed_from,
            } => WireBoardChangeOp::BoardSet {
                title: title.clone(),
                renamed_from: renamed_from.clone(),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use delta_model::{
        GroupChange, GroupMention, LaneChange, LaneMention, LaneMove, NodeMention, NoteChange,
    };

    use super::*;

    #[test]
    fn a_rename_serializes_with_both_labels() {
        let op = OpDescription::NodeSet {
            node: NodeMention {
                id: "n-1".into(),
                label: "API server".into(),
            },
            renamed_from: Some("API".into()),
            note: NoteChange::Set("public".into()),
            lane: LaneChange::Kept,
            group: GroupChange::Kept,
        };
        assert_eq!(
            serde_json::to_value(WireBoardChangeOp::from(&op)).unwrap(),
            serde_json::json!({
                "kind": "node-set",
                "node": { "id": "n-1", "label": "API server" },
                "renamed_from": "API",
                "note": { "change": "set", "text": "public" },
                "lane": { "change": "kept" },
                "group": { "change": "kept" },
            }),
        );
    }

    #[test]
    fn a_change_of_lane_serializes_with_both_lanes() {
        let op = OpDescription::NodeSet {
            node: NodeMention {
                id: "n-1".into(),
                label: "Pack".into(),
            },
            renamed_from: None,
            note: NoteChange::Kept,
            lane: LaneChange::Moved {
                from: None,
                to: Some(LaneMention {
                    id: "shop".into(),
                    label: "Shop".into(),
                }),
            },
            group: GroupChange::Kept,
        };
        assert_eq!(
            serde_json::to_value(WireBoardChangeOp::from(&op)).unwrap()["lane"],
            serde_json::json!({
                "change": "moved",
                "from": null,
                "to": { "id": "shop", "label": "Shop" },
            }),
        );
    }

    #[test]
    fn a_group_operation_serializes_with_the_group_around_it_as_outer() {
        let mention = |id: &str, label: &str| GroupMention {
            id: id.into(),
            label: label.into(),
        };
        let subnet = serde_json::json!({ "id": "subnet", "label": "Subnet" });
        let vpc = serde_json::json!({ "id": "vpc", "label": "VPC" });
        for (op, json) in [
            (
                OpDescription::GroupSet {
                    group: mention("subnet", "Subnet"),
                    renamed_from: None,
                    outer: GroupChange::Moved {
                        from: None,
                        to: Some(mention("vpc", "VPC")),
                    },
                },
                serde_json::json!({
                    "kind": "group-set",
                    "group": subnet,
                    "renamed_from": null,
                    "outer": { "change": "moved", "from": null, "to": vpc },
                }),
            ),
            (
                OpDescription::GroupRemoved {
                    group: mention("subnet", "Subnet"),
                    nodes: vec![NodeMention {
                        id: "n-1".into(),
                        label: "API".into(),
                    }],
                    lanes: vec![],
                    groups: vec![],
                    outer: Some(mention("vpc", "VPC")),
                },
                serde_json::json!({
                    "kind": "group-removed",
                    "group": subnet,
                    "nodes": [{ "id": "n-1", "label": "API" }],
                    "lanes": [],
                    "groups": [],
                    "outer": vpc,
                }),
            ),
        ] {
            assert_eq!(
                serde_json::to_value(WireBoardChangeOp::from(&op)).unwrap(),
                json
            );
        }
    }

    #[test]
    fn a_lane_change_serializes_with_its_new_place() {
        let mention = |id: &str, label: &str| LaneMention {
            id: id.into(),
            label: label.into(),
        };
        for (moved, json) in [
            (LaneMove::Kept, serde_json::json!({ "change": "kept" })),
            (
                LaneMove::Before(mention("shop", "Shop")),
                serde_json::json!({ "change": "before", "lane": { "id": "shop", "label": "Shop" } }),
            ),
            (
                LaneMove::ToRightEnd,
                serde_json::json!({ "change": "to-right-end" }),
            ),
        ] {
            let op = OpDescription::LaneSet {
                lane: mention("l-1", "Depot"),
                renamed_from: None,
                moved,
                group: GroupChange::Kept,
            };
            assert_eq!(
                serde_json::to_value(WireBoardChangeOp::from(&op)).unwrap(),
                serde_json::json!({
                    "kind": "lane-set",
                    "lane": { "id": "l-1", "label": "Depot" },
                    "renamed_from": null,
                    "moved": json,
                    "group": { "change": "kept" },
                }),
            );
        }
    }
}
