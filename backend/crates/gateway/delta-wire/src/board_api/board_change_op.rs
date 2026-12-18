//! What one recorded operation on a board did.

use delta_model::OpDescription;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireEdgeMention, WireNodeMention, WireNoteChange};

/// What one recorded operation did, internally tagged by `kind`, told with
/// the labels and notes as they stood when it ran, so that it reads without
/// the board. Wire twin of the domain [`OpDescription`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "kebab-case")]
#[ts(rename = "BoardChangeOp")]
pub enum WireBoardChangeOp {
    /// A node was added with this label and note.
    NodeAdded {
        node: WireNodeMention,
        note: Option<String>,
    },
    /// A node was changed: `node` has the label after the change,
    /// `renamed_from` the label before it when the label changed.
    NodeSet {
        node: WireNodeMention,
        renamed_from: Option<String>,
        note: WireNoteChange,
    },
    /// A node was removed, with the edges that went with it.
    NodeRemoved {
        node: WireNodeMention,
        edges: Vec<WireEdgeMention>,
    },
    /// An edge was added.
    EdgeAdded { edge: WireEdgeMention },
    /// An edge's label was set (`edge.label`) or cleared (`null`);
    /// `old_label` is the label before.
    EdgeSet {
        edge: WireEdgeMention,
        old_label: Option<String>,
    },
    /// An edge was removed.
    EdgeRemoved { edge: WireEdgeMention },
}

impl From<&OpDescription> for WireBoardChangeOp {
    fn from(op: &OpDescription) -> Self {
        match op {
            OpDescription::NodeAdded { node, note } => WireBoardChangeOp::NodeAdded {
                node: node.into(),
                note: note.clone(),
            },
            OpDescription::NodeSet {
                node,
                renamed_from,
                note,
            } => WireBoardChangeOp::NodeSet {
                node: node.into(),
                renamed_from: renamed_from.clone(),
                note: note.into(),
            },
            OpDescription::NodeRemoved { node, edges } => WireBoardChangeOp::NodeRemoved {
                node: node.into(),
                edges: edges.iter().map(WireEdgeMention::from).collect(),
            },
            OpDescription::EdgeAdded { edge } => WireBoardChangeOp::EdgeAdded { edge: edge.into() },
            OpDescription::EdgeSet { edge, old_label } => WireBoardChangeOp::EdgeSet {
                edge: edge.into(),
                old_label: old_label.clone(),
            },
            OpDescription::EdgeRemoved { edge } => {
                WireBoardChangeOp::EdgeRemoved { edge: edge.into() }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use delta_model::{NodeMention, NoteChange};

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
        };
        assert_eq!(
            serde_json::to_value(WireBoardChangeOp::from(&op)).unwrap(),
            serde_json::json!({
                "kind": "node-set",
                "node": { "id": "n-1", "label": "API server" },
                "renamed_from": "API",
                "note": { "change": "set", "text": "public" },
            }),
        );
    }
}
