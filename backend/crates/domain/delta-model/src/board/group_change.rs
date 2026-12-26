//! What an operation did to the group something is directly in.

use super::GroupMention;

/// What setting a node, a lane or a group did to the group it is directly in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GroupChange {
    /// It is directly in the group it was in, or still in none.
    Kept,
    /// It went from one group to another; `None` stands for no group, and the
    /// two always differ.
    Moved {
        from: Option<GroupMention>,
        to: Option<GroupMention>,
    },
}

impl GroupChange {
    /// The change from being in `from` to being in `to`.
    pub(super) fn between(from: Option<GroupMention>, to: Option<GroupMention>) -> GroupChange {
        if from == to {
            GroupChange::Kept
        } else {
            GroupChange::Moved { from, to }
        }
    }
}
