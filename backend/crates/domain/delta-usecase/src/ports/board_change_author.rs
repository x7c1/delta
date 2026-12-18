//! Who changed a board through Delta.

/// Who changed a board through Delta, as a `board_changed` event says it:
/// told apart by the route the change came through.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BoardChangeAuthor {
    /// The session's agent, through the board API (`/board/*`) behind its
    /// board token.
    Agent,
    /// A person, through the browser's board endpoints (`/api/*`) behind the
    /// bearer token.
    Person,
}
