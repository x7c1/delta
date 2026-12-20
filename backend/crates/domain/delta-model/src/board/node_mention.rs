//! A node as a description of an operation names it.

use super::{Node, NodeId};

/// A node as an [`OpDescription`](super::OpDescription) names it: its id and
/// its label at the time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NodeMention {
    pub id: NodeId,
    pub label: String,
}

impl NodeMention {
    /// The node `id` named by `node`'s label, or by the id itself when the
    /// board has no such node.
    pub(crate) fn of(id: &NodeId, node: Option<&Node>) -> NodeMention {
        NodeMention {
            id: id.clone(),
            label: node.map_or_else(|| id.as_str().to_owned(), |node| node.label.clone()),
        }
    }
}
