//! The stored form of a [`GroupChange`].

use delta_model::{GroupChange, GroupMention};
use serde::{Deserialize, Serialize};

use super::GroupRecord;

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "snake_case")]
pub(super) enum GroupChangeRecord {
    #[default]
    Kept,
    Moved {
        from: Option<GroupRecord>,
        to: Option<GroupRecord>,
    },
}

impl From<&GroupChange> for GroupChangeRecord {
    fn from(group: &GroupChange) -> Self {
        match group {
            GroupChange::Kept => GroupChangeRecord::Kept,
            GroupChange::Moved { from, to } => GroupChangeRecord::Moved {
                from: from.as_ref().map(GroupRecord::from),
                to: to.as_ref().map(GroupRecord::from),
            },
        }
    }
}

impl From<GroupChangeRecord> for GroupChange {
    fn from(record: GroupChangeRecord) -> Self {
        match record {
            GroupChangeRecord::Kept => GroupChange::Kept,
            GroupChangeRecord::Moved { from, to } => GroupChange::Moved {
                from: from.map(GroupMention::from),
                to: to.map(GroupMention::from),
            },
        }
    }
}
