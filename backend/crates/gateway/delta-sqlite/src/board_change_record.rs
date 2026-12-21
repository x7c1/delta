//! The stored form of a recorded board operation (`board_change.op`).

use delta_model::{EdgeMention, NodeMention, NoteChange, OpDescription};
use serde::{Deserialize, Serialize};

/// One recorded operation as persisted in the `board_change.op` column.
///
/// Mirrors the domain [`OpDescription`] variant for variant; this twin
/// carries the serialization the domain type must not know about: the `kind`
/// tag and the snake_case names.
#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum OpRecord {
    NodeAdded {
        node: NodeRecord,
        note: Option<String>,
    },
    NodeSet {
        node: NodeRecord,
        renamed_from: Option<String>,
        note: NoteRecord,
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
            OpDescription::NodeAdded { node, note } => OpRecord::NodeAdded {
                node: node.into(),
                note: note.clone(),
            },
            OpDescription::NodeSet {
                node,
                renamed_from,
                note,
            } => OpRecord::NodeSet {
                node: node.into(),
                renamed_from: renamed_from.clone(),
                note: note.into(),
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
            OpRecord::NodeAdded { node, note } => OpDescription::NodeAdded {
                node: node.into(),
                note,
            },
            OpRecord::NodeSet {
                node,
                renamed_from,
                note,
            } => OpDescription::NodeSet {
                node: node.into(),
                renamed_from,
                note: note.into(),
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
}
