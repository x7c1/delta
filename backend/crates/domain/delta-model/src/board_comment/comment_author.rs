//! Who wrote a comment.

/// Who wrote a comment on a board: the session's agent, or a person in the
/// browser.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommentAuthor {
    Agent,
    Person,
}
