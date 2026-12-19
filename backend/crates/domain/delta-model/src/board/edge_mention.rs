//! An edge as a description of an operation names it.

use super::{EdgeId, NodeMention};

/// An edge as an [`OpDescription`](super::OpDescription) names it: its id, its
/// two ends with their labels and its own label, at the time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EdgeMention {
    pub id: EdgeId,
    pub from: NodeMention,
    pub to: NodeMention,
    pub label: Option<String>,
}
