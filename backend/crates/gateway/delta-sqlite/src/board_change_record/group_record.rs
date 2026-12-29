//! The stored form of a [`GroupMention`].

use delta_model::GroupMention;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct GroupRecord {
    id: String,
    label: String,
}

impl From<&GroupMention> for GroupRecord {
    fn from(group: &GroupMention) -> Self {
        GroupRecord {
            id: group.id.0.clone(),
            label: group.label.clone(),
        }
    }
}

impl From<GroupRecord> for GroupMention {
    fn from(record: GroupRecord) -> Self {
        GroupMention {
            id: record.id.into(),
            label: record.label,
        }
    }
}
