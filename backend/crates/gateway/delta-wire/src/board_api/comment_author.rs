//! Who wrote a comment on a board. Wire twin of [`CommentAuthor`].

use delta_model::CommentAuthor;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Who wrote a comment on a board. Wire twin of [`CommentAuthor`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename = "CommentAuthor")]
pub enum WireCommentAuthor {
    /// The session's agent, through the board API (`/board/*`).
    Agent,
    /// A person, in the browser.
    Person,
}

impl From<CommentAuthor> for WireCommentAuthor {
    fn from(author: CommentAuthor) -> Self {
        match author {
            CommentAuthor::Agent => WireCommentAuthor::Agent,
            CommentAuthor::Person => WireCommentAuthor::Person,
        }
    }
}
