//! What one applied operation did, told so that it reads without the board.

use super::{
    EdgeMention, GroupChange, GroupMention, LaneChange, LaneMention, LaneMove, NodeMention,
    NoteChange,
};

/// What one operation of a batch did, self-contained: the ids it touched and
/// the labels and notes a reader needs to follow it without the board at
/// hand, as they stood when that operation ran.
///
/// [`Board::apply_described`](super::Board::apply_described) returns one per
/// operation, beside its [`Applied`](super::Applied). Delta records these to
/// tell the agent what a person changed on a board.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpDescription {
    /// A group was added, directly in the group `outer`, or in none.
    GroupAdded {
        group: GroupMention,
        outer: Option<GroupMention>,
    },
    /// A group was changed. `group` carries the label after the change;
    /// `renamed_from` the label before it, when the label changed; `outer`
    /// what became of the group it is directly in.
    GroupSet {
        group: GroupMention,
        renamed_from: Option<String>,
        outer: GroupChange,
    },
    /// A group was removed; these nodes, lanes and groups (each in board
    /// order) were directly in it and are in the group `outer` now, or in none.
    GroupRemoved {
        group: GroupMention,
        nodes: Vec<NodeMention>,
        lanes: Vec<LaneMention>,
        groups: Vec<GroupMention>,
        outer: Option<GroupMention>,
    },
    /// A lane was added in this group, in front of `before` or at the right
    /// end when `None`.
    LaneAdded {
        lane: LaneMention,
        before: Option<LaneMention>,
        group: Option<GroupMention>,
    },
    /// A lane was changed. `lane` carries the label after the change;
    /// `renamed_from` the label before it, when the label changed. When
    /// `group` changed, `moved` is the lane's place in the new group, never
    /// [`LaneMove::Kept`].
    LaneSet {
        lane: LaneMention,
        renamed_from: Option<String>,
        moved: LaneMove,
        group: GroupChange,
    },
    /// A lane was removed; these nodes (in board order) were in it and are
    /// directly in `group` now, the group it was in, or in no container.
    LaneRemoved {
        lane: LaneMention,
        nodes: Vec<NodeMention>,
        group: Option<GroupMention>,
    },
    /// A node was added with this label and note, in this lane or directly in
    /// this group.
    NodeAdded {
        node: NodeMention,
        note: Option<String>,
        lane: Option<LaneMention>,
        group: Option<GroupMention>,
    },
    /// A node was changed. `node` carries the label after the change;
    /// `renamed_from` the label before it, when the label changed. A node that
    /// went between a lane and a group has moved in both `lane` and `group`.
    NodeSet {
        node: NodeMention,
        renamed_from: Option<String>,
        note: NoteChange,
        lane: LaneChange,
        group: GroupChange,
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
