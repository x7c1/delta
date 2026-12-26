//! The stored form of a [`NoteChange`].

use delta_model::NoteChange;
use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "snake_case")]
pub(super) enum NoteRecord {
    Kept,
    Set { text: String },
    Cleared,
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
