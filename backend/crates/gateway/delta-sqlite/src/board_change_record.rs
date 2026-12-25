//! The stored form of a recorded board operation (`board_change.op`).

use delta_model::{
    EdgeMention, LaneChange, LaneMention, LaneMove, NodeMention, NoteChange, OpDescription,
};
use serde::{Deserialize, Serialize};

/// One recorded operation as persisted in the `board_change.op` column.
///
/// Mirrors the domain [`OpDescription`] variant for variant; this twin
/// carries the serialization the domain type must not know about: the `kind`
/// tag and the snake_case names.
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum OpRecord {
    LaneAdded {
        lane: LaneRecord,
        before: Option<LaneRecord>,
    },
    LaneSet {
        lane: LaneRecord,
        renamed_from: Option<String>,
        moved: LaneMoveRecord,
    },
    LaneRemoved {
        lane: LaneRecord,
        nodes: Vec<NodeRecord>,
    },
    NodeAdded {
        node: NodeRecord,
        note: Option<String>,
        /// Absent when the node was added to no lane, and in records written
        /// before boards had lanes.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        lane: Option<LaneRecord>,
    },
    NodeSet {
        node: NodeRecord,
        renamed_from: Option<String>,
        note: NoteRecord,
        /// Absent in records written before boards had lanes.
        #[serde(default)]
        lane: LaneChangeRecord,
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

#[derive(Debug, Serialize, Deserialize)]
struct LaneRecord {
    id: String,
    label: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "snake_case")]
enum LaneChangeRecord {
    #[default]
    Kept,
    Moved {
        from: Option<LaneRecord>,
        to: Option<LaneRecord>,
    },
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "snake_case")]
enum LaneMoveRecord {
    Kept,
    Before { lane: LaneRecord },
    ToRightEnd,
}

#[derive(Debug, Serialize, Deserialize)]
struct NodeRecord {
    id: String,
    label: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct EdgeRecord {
    id: String,
    from: NodeRecord,
    to: NodeRecord,
    label: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "snake_case")]
enum NoteRecord {
    Kept,
    Set { text: String },
    Cleared,
}

impl From<&LaneMention> for LaneRecord {
    fn from(lane: &LaneMention) -> Self {
        LaneRecord {
            id: lane.id.0.clone(),
            label: lane.label.clone(),
        }
    }
}

impl From<LaneRecord> for LaneMention {
    fn from(record: LaneRecord) -> Self {
        LaneMention {
            id: record.id.into(),
            label: record.label,
        }
    }
}

impl From<&LaneChange> for LaneChangeRecord {
    fn from(lane: &LaneChange) -> Self {
        match lane {
            LaneChange::Kept => LaneChangeRecord::Kept,
            LaneChange::Moved { from, to } => LaneChangeRecord::Moved {
                from: from.as_ref().map(LaneRecord::from),
                to: to.as_ref().map(LaneRecord::from),
            },
        }
    }
}

impl From<LaneChangeRecord> for LaneChange {
    fn from(record: LaneChangeRecord) -> Self {
        match record {
            LaneChangeRecord::Kept => LaneChange::Kept,
            LaneChangeRecord::Moved { from, to } => LaneChange::Moved {
                from: from.map(LaneMention::from),
                to: to.map(LaneMention::from),
            },
        }
    }
}

impl From<&LaneMove> for LaneMoveRecord {
    fn from(moved: &LaneMove) -> Self {
        match moved {
            LaneMove::Kept => LaneMoveRecord::Kept,
            LaneMove::Before(lane) => LaneMoveRecord::Before { lane: lane.into() },
            LaneMove::ToRightEnd => LaneMoveRecord::ToRightEnd,
        }
    }
}

impl From<LaneMoveRecord> for LaneMove {
    fn from(record: LaneMoveRecord) -> Self {
        match record {
            LaneMoveRecord::Kept => LaneMove::Kept,
            LaneMoveRecord::Before { lane } => LaneMove::Before(lane.into()),
            LaneMoveRecord::ToRightEnd => LaneMove::ToRightEnd,
        }
    }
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

impl From<&NoteChange> for NoteRecord {
    fn from(note: &NoteChange) -> Self {
        match note {
            NoteChange::Kept => NoteRecord::Kept,
            NoteChange::Set(text) => NoteRecord::Set { text: text.clone() },
            NoteChange::Cleared => NoteRecord::Cleared,
        }
    }
}

impl From<NoteRecord> for NoteChange {
    fn from(record: NoteRecord) -> Self {
        match record {
            NoteRecord::Kept => NoteChange::Kept,
            NoteRecord::Set { text } => NoteChange::Set(text),
            NoteRecord::Cleared => NoteChange::Cleared,
        }
    }
}

impl From<&OpDescription> for OpRecord {
    fn from(op: &OpDescription) -> Self {
        match op {
            OpDescription::LaneAdded { lane, before } => OpRecord::LaneAdded {
                lane: lane.into(),
                before: before.as_ref().map(LaneRecord::from),
            },
            OpDescription::LaneSet {
                lane,
                renamed_from,
                moved,
            } => OpRecord::LaneSet {
                lane: lane.into(),
                renamed_from: renamed_from.clone(),
                moved: moved.into(),
            },
            OpDescription::LaneRemoved { lane, nodes } => OpRecord::LaneRemoved {
                lane: lane.into(),
                nodes: nodes.iter().map(NodeRecord::from).collect(),
            },
            OpDescription::NodeAdded { node, note, lane } => OpRecord::NodeAdded {
                node: node.into(),
                note: note.clone(),
                lane: lane.as_ref().map(LaneRecord::from),
            },
            OpDescription::NodeSet {
                node,
                renamed_from,
                note,
                lane,
            } => OpRecord::NodeSet {
                node: node.into(),
                renamed_from: renamed_from.clone(),
                note: note.into(),
                lane: lane.into(),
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
            OpRecord::LaneAdded { lane, before } => OpDescription::LaneAdded {
                lane: lane.into(),
                before: before.map(LaneMention::from),
            },
            OpRecord::LaneSet {
                lane,
                renamed_from,
                moved,
            } => OpDescription::LaneSet {
                lane: lane.into(),
                renamed_from,
                moved: moved.into(),
            },
            OpRecord::LaneRemoved { lane, nodes } => OpDescription::LaneRemoved {
                lane: lane.into(),
                nodes: nodes.into_iter().map(NodeMention::from).collect(),
            },
            OpRecord::NodeAdded { node, note, lane } => OpDescription::NodeAdded {
                node: node.into(),
                note,
                lane: lane.map(LaneMention::from),
            },
            OpRecord::NodeSet {
                node,
                renamed_from,
                note,
                lane,
            } => OpDescription::NodeSet {
                node: node.into(),
                renamed_from,
                note: note.into(),
                lane: lane.into(),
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

/// The `board_change.op` column value of `op`.
pub(crate) fn encode_op(op: &OpDescription) -> Result<String, serde_json::Error> {
    serde_json::to_string(&OpRecord::from(op))
}

/// An `op` column value read back.
pub(crate) fn decode_op(json: &str) -> Result<OpDescription, serde_json::Error> {
    serde_json::from_str::<OpRecord>(json).map(OpDescription::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mention(id: &str, label: &str) -> NodeMention {
        NodeMention {
            id: id.into(),
            label: label.into(),
        }
    }

    #[test]
    fn a_node_removal_round_trips_with_its_edges() {
        let op = OpDescription::NodeRemoved {
            node: mention("c", "Cache"),
            edges: vec![EdgeMention {
                id: "e-1".into(),
                from: mention("c", "Cache"),
                to: mention("d", "Database"),
                label: Some("reads".into()),
            }],
        };
        let json = encode_op(&op).unwrap();
        assert!(json.starts_with(r#"{"kind":"node_removed","#), "{json}");
        assert_eq!(decode_op(&json).unwrap(), op);
    }

    #[test]
    fn a_note_change_round_trips() {
        for note in [
            NoteChange::Kept,
            NoteChange::Set("text".into()),
            NoteChange::Cleared,
        ] {
            let op = OpDescription::NodeSet {
                node: NodeMention {
                    id: "a".into(),
                    label: "A".into(),
                },
                renamed_from: Some("Old".into()),
                note,
                lane: LaneChange::Kept,
            };
            assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
        }
    }

    #[test]
    fn an_edge_set_written_before_ends_could_move_still_reads() {
        let json = r#"{"kind":"edge_set","edge":{"id":"e-1","from":{"id":"a","label":"A"},"to":{"id":"b","label":"B"},"label":"puts"},"old_label":"enqueues"}"#;
        assert_eq!(
            decode_op(json).unwrap(),
            OpDescription::EdgeSet {
                edge: EdgeMention {
                    id: "e-1".into(),
                    from: mention("a", "A"),
                    to: mention("b", "B"),
                    label: Some("puts".into()),
                },
                old_label: Some("enqueues".into()),
                old_from: None,
                old_to: None,
            }
        );
    }

    #[test]
    fn a_moved_edge_round_trips_with_its_old_ends() {
        let op = OpDescription::EdgeSet {
            edge: EdgeMention {
                id: "e-1".into(),
                from: mention("c", "Cache"),
                to: mention("d", "Database"),
                label: None,
            },
            old_label: None,
            old_from: Some(mention("a", "API")),
            old_to: Some(mention("b", "Queue")),
        };
        assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
    }

    #[test]
    fn a_title_change_round_trips() {
        let op = OpDescription::BoardSet {
            title: "Checkout".into(),
            renamed_from: Some("Sample".into()),
        };
        let json = encode_op(&op).unwrap();
        assert!(json.starts_with(r#"{"kind":"board_set","#), "{json}");
        assert_eq!(decode_op(&json).unwrap(), op);
    }

    fn lane(id: &str, label: &str) -> LaneMention {
        LaneMention {
            id: id.into(),
            label: label.into(),
        }
    }

    #[test]
    fn each_lane_operation_round_trips() {
        let set = |moved| OpDescription::LaneSet {
            lane: lane("shop", "Shop"),
            renamed_from: Some("Store".into()),
            moved,
        };
        for op in [
            OpDescription::LaneAdded {
                lane: lane("shop", "Shop"),
                before: Some(lane("depot", "Depot")),
            },
            OpDescription::LaneAdded {
                lane: lane("shop", "Shop"),
                before: None,
            },
            set(LaneMove::Kept),
            set(LaneMove::Before(lane("depot", "Depot"))),
            set(LaneMove::ToRightEnd),
            OpDescription::LaneRemoved {
                lane: lane("shop", "Shop"),
                nodes: vec![mention("a", "Pack")],
            },
        ] {
            assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
        }
    }

    #[test]
    fn a_nodes_lane_and_its_change_round_trip() {
        for op in [
            OpDescription::NodeAdded {
                node: mention("a", "Pack"),
                note: None,
                lane: Some(lane("shop", "Shop")),
            },
            OpDescription::NodeSet {
                node: mention("a", "Pack"),
                renamed_from: None,
                note: NoteChange::Kept,
                lane: LaneChange::Moved {
                    from: Some(lane("shop", "Shop")),
                    to: None,
                },
            },
        ] {
            assert_eq!(decode_op(&encode_op(&op).unwrap()).unwrap(), op);
        }
    }

    #[test]
    fn node_records_written_before_boards_had_lanes_still_read() {
        let node = r#""node":{"id":"a","label":"A"}"#;
        assert_eq!(
            decode_op(&format!(r#"{{"kind":"node_added",{node},"note":null}}"#)).unwrap(),
            OpDescription::NodeAdded {
                node: mention("a", "A"),
                note: None,
                lane: None,
            }
        );
        assert_eq!(
            decode_op(&format!(
                r#"{{"kind":"node_set",{node},"renamed_from":"B","note":{{"change":"kept"}}}}"#
            ))
            .unwrap(),
            OpDescription::NodeSet {
                node: mention("a", "A"),
                renamed_from: Some("B".into()),
                note: NoteChange::Kept,
                lane: LaneChange::Kept,
            }
        );
    }
}
