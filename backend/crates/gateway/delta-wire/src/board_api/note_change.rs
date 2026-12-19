//! What a recorded node change did to the note.

use delta_model::NoteChange;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// What a node change did to the note, tagged by `change`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "change", rename_all = "kebab-case")]
#[ts(rename = "NoteChange")]
pub enum WireNoteChange {
    Kept,
    Set { text: String },
    Cleared,
}

impl From<&NoteChange> for WireNoteChange {
    fn from(note: &NoteChange) -> Self {
        match note {
            NoteChange::Kept => WireNoteChange::Kept,
            NoteChange::Set(text) => WireNoteChange::Set { text: text.clone() },
            NoteChange::Cleared => WireNoteChange::Cleared,
        }
    }
}
