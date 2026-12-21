//! What one applied operation did, told so that it reads without the board.

use super::{EdgeMention, NodeMention, NoteChange};

/// What one operation of a batch did, self-contained: the ids it touched and
/// the labels and notes a reader needs to follow it without the board at
/// hand, as they stood when that operation ran.
///
/// [`Board::apply_described`](super::Board::apply_described) returns one per
/// operation, beside its [`Applied`](super::Applied). Delta records these to
/// tell the agent what a person changed on a board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpDescription {
    /// A node was added with this label and note.
    NodeAdded {
        node: NodeMention,
        note: Option<String>,
    },
    /// A node was changed. `node` carries the label after the change;
    /// `renamed_from` the label before it, when the label changed.
    NodeSet {
        node: NodeMention,
        renamed_from: Option<String>,
        note: NoteChange,
    },
    /// A node was removed, together with these edges (in board order).
    NodeRemoved {
        node: NodeMention,
        edges: Vec<EdgeMention>,
    },
    /// An edge was added.
    EdgeAdded { edge: EdgeMention },
    /// An edge was changed. `edge` carries its ends and label after the
    /// change, `old_label` the label before it (the same as `edge.label` when
    /// the label was left), and `old_from` / `old_to` the end before the
    /// change when that end moved.
    EdgeSet {
        edge: EdgeMention,
        old_label: Option<String>,
        old_from: Option<NodeMention>,
        old_to: Option<NodeMention>,
    },
    /// An edge was removed.
    EdgeRemoved { edge: EdgeMention },
    /// The board's title was set to `title`; `renamed_from` carries the title
    /// before it, when it changed.
    BoardSet {
        title: String,
        renamed_from: Option<String>,
    },
}
