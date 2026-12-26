//! A group as a description of an operation names it.

use super::{Group, GroupId};

/// A group as an [`OpDescription`](super::OpDescription) names it: its id and
/// its label at the time.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupMention {
    pub id: GroupId,
    pub label: String,
}

impl GroupMention {
    /// `group` as a description names it.
    pub(crate) fn of(group: &Group) -> GroupMention {
        GroupMention {
            id: group.id.clone(),
            label: group.label.clone(),
        }
    }
}
