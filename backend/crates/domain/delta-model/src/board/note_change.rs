//! What changing a node did to its note.

/// What a [`BoardOp::SetNode`](super::BoardOp::SetNode) did to the note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NoteChange {
    /// The note is as it was.
    Kept,
    /// The note is now this text.
    Set(String),
    /// The note was removed.
    Cleared,
}
