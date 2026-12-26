//! The stored form of an [`OpDescription`].

use delta_model::{EdgeMention, GroupMention, LaneMention, NodeMention, OpDescription};
use serde::{Deserialize, Serialize};

use super::{
    EdgeRecord, GroupChangeRecord, GroupRecord, LaneChangeRecord, LaneMoveRecord, LaneRecord,
    NodeRecord, NoteRecord,
};

/// One recorded operation as persisted in the `board_change.op` column.
///
/// Mirrors the domain [`OpDescription`] variant for variant; this twin
/// carries the serialization the domain type must not know about: the `kind`
/// tag and the snake_case names. The `group` of a lane or node operation is
/// absent from records written before boards had groups.
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(super) enum OpRecord {
    GroupAdded {
        group: GroupRecord,
        outer: Option<GroupRecord>,
    },
    GroupSet {
        group: GroupRecord,
        renamed_from: Option<String>,
        outer: GroupChangeRecord,
    },
    GroupRemoved {
        group: GroupRecord,
        nodes: Vec<NodeRecord>,
        lanes: Vec<LaneRecord>,
        groups: Vec<GroupRecord>,
        outer: Option<GroupRecord>,
    },
    LaneAdded {
        lane: LaneRecord,
        before: Option<LaneRecord>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        group: Option<GroupRecord>,
    },
    LaneSet {
        lane: LaneRecord,
        renamed_from: Option<String>,
        moved: LaneMoveRecord,
        #[serde(default)]
        group: GroupChangeRecord,
    },
    LaneRemoved {
        lane: LaneRecord,
        nodes: Vec<NodeRecord>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        group: Option<GroupRecord>,
    },
    NodeAdded {
        node: NodeRecord,
        note: Option<String>,
        /// Absent when the node was added to no lane, and in records written
        /// before boards had lanes.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        lane: Option<LaneRecord>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        group: Option<GroupRecord>,
    },
    NodeSet {
        node: NodeRecord,
        renamed_from: Option<String>,
        note: NoteRecord,
        /// Absent in records written before boards had lanes.
        #[serde(default)]
        lane: LaneChangeRecord,
        #[serde(default)]
        group: GroupChangeRecord,
    },
    NodeRemoved {
        node: NodeRecord,
        edges: Vec<EdgeRecord>,
    },
    EdgeAdded {
        edge: EdgeRecord,
    },
    EdgeSet {
        edge: EdgeRecord,
        old_label: Option<String>,
        /// Absent in records written before an edge's ends could move.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        old_from: Option<NodeRecord>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        old_to: Option<NodeRecord>,
    },
    EdgeRemoved {
        edge: EdgeRecord,
    },
    BoardSet {
        title: String,
        renamed_from: Option<String>,
    },
}

impl From<&OpDescription> for OpRecord {
    fn from(op: &OpDescription) -> Self {
        match op {
            OpDescription::GroupAdded { group, outer } => OpRecord::GroupAdded {
                group: group.into(),
                outer: outer.as_ref().map(GroupRecord::from),
            },
            OpDescription::GroupSet {
                group,
                renamed_from,
                outer,
            } => OpRecord::GroupSet {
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
            } => OpRecord::GroupRemoved {
                group: group.into(),
                nodes: nodes.iter().map(NodeRecord::from).collect(),
                lanes: lanes.iter().map(LaneRecord::from).collect(),
                groups: groups.iter().map(GroupRecord::from).collect(),
                outer: outer.as_ref().map(GroupRecord::from),
            },
            OpDescription::LaneAdded {
                lane,
                before,
                group,
            } => OpRecord::LaneAdded {
                lane: lane.into(),
                before: before.as_ref().map(LaneRecord::from),
                group: group.as_ref().map(GroupRecord::from),
            },
            OpDescription::LaneSet {
                lane,
                renamed_from,
                moved,
                group,
            } => OpRecord::LaneSet {
                lane: lane.into(),
                renamed_from: renamed_from.clone(),
                moved: moved.into(),
                group: group.into(),
            },
            OpDescription::LaneRemoved { lane, nodes, group } => OpRecord::LaneRemoved {
                lane: lane.into(),
                nodes: nodes.iter().map(NodeRecord::from).collect(),
                group: group.as_ref().map(GroupRecord::from),
            },
            OpDescription::NodeAdded {
                node,
                note,
                lane,
                group,
            } => OpRecord::NodeAdded {
                node: node.into(),
                note: note.clone(),
                lane: lane.as_ref().map(LaneRecord::from),
                group: group.as_ref().map(GroupRecord::from),
            },
            OpDescription::NodeSet {
                node,
                renamed_from,
                note,
                lane,
                group,
            } => OpRecord::NodeSet {
                node: node.into(),
                renamed_from: renamed_from.clone(),
                note: note.into(),
                lane: lane.into(),
                group: group.into(),
            },
            OpDescription::NodeRemoved { node, edges } => OpRecord::NodeRemoved {
                node: node.into(),
                edges: edges.iter().map(EdgeRecord::from).collect(),
            },
            OpDescription::EdgeAdded { edge } => OpRecord::EdgeAdded { edge: edge.into() },
            OpDescription::EdgeSet {
                edge,
                old_label,
                old_from,
                old_to,
            } => OpRecord::EdgeSet {
                edge: edge.into(),
                old_label: old_label.clone(),
                old_from: old_from.as_ref().map(NodeRecord::from),
                old_to: old_to.as_ref().map(NodeRecord::from),
            },
            OpDescription::EdgeRemoved { edge } => OpRecord::EdgeRemoved { edge: edge.into() },
            OpDescription::BoardSet {
                title,
                renamed_from,
            } => OpRecord::BoardSet {
                title: title.clone(),
                renamed_from: renamed_from.clone(),
            },
        }
    }
}

impl From<OpRecord> for OpDescription {
    fn from(record: OpRecord) -> Self {
        match record {
            OpRecord::GroupAdded { group, outer } => OpDescription::GroupAdded {
                group: group.into(),
                outer: outer.map(GroupMention::from),
            },
            OpRecord::GroupSet {
                group,
                renamed_from,
                outer,
            } => OpDescription::GroupSet {
                group: group.into(),
                renamed_from,
                outer: outer.into(),
            },
            OpRecord::GroupRemoved {
                group,
                nodes,
                lanes,
                groups,
                outer,
            } => OpDescription::GroupRemoved {
                group: group.into(),
                nodes: nodes.into_iter().map(NodeMention::from).collect(),
                lanes: lanes.into_iter().map(LaneMention::from).collect(),
                groups: groups.into_iter().map(GroupMention::from).collect(),
                outer: outer.map(GroupMention::from),
            },
            OpRecord::LaneAdded {
                lane,
                before,
                group,
            } => OpDescription::LaneAdded {
                lane: lane.into(),
                before: before.map(LaneMention::from),
                group: group.map(GroupMention::from),
            },
            OpRecord::LaneSet {
                lane,
                renamed_from,
                moved,
                group,
            } => OpDescription::LaneSet {
                lane: lane.into(),
                renamed_from,
                moved: moved.into(),
                group: group.into(),
            },
            OpRecord::LaneRemoved { lane, nodes, group } => OpDescription::LaneRemoved {
                lane: lane.into(),
                nodes: nodes.into_iter().map(NodeMention::from).collect(),
                group: group.map(GroupMention::from),
            },
            OpRecord::NodeAdded {
                node,
                note,
                lane,
                group,
            } => OpDescription::NodeAdded {
                node: node.into(),
                note,
                lane: lane.map(LaneMention::from),
                group: group.map(GroupMention::from),
            },
            OpRecord::NodeSet {
                node,
                renamed_from,
                note,
                lane,
                group,
            } => OpDescription::NodeSet {
                node: node.into(),
                renamed_from,
                note: note.into(),
                lane: lane.into(),
                group: group.into(),
            },
            OpRecord::NodeRemoved { node, edges } => OpDescription::NodeRemoved {
                node: node.into(),
                edges: edges.into_iter().map(EdgeMention::from).collect(),
            },
            OpRecord::EdgeAdded { edge } => OpDescription::EdgeAdded { edge: edge.into() },
            OpRecord::EdgeSet {
                edge,
                old_label,
                old_from,
                old_to,
            } => OpDescription::EdgeSet {
                edge: edge.into(),
                old_label,
                old_from: old_from.map(NodeMention::from),
                old_to: old_to.map(NodeMention::from),
            },
            OpRecord::EdgeRemoved { edge } => OpDescription::EdgeRemoved { edge: edge.into() },
            OpRecord::BoardSet {
                title,
                renamed_from,
            } => OpDescription::BoardSet {
                title,
                renamed_from,
            },
        }
    }
}
