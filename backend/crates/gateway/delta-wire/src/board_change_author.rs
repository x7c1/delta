//! Who changed a board through Delta. Wire twin of [`BoardChangeAuthor`].

use delta_usecase::BoardChangeAuthor;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Who changed a board through Delta. Wire twin of [`BoardChangeAuthor`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename = "BoardChangeAuthor")]
pub enum WireBoardChangeAuthor {
    /// The session's agent, through the board API (`/board/*`).
    Agent,
    /// A person, through the browser's board endpoints (`/api/*`).
    Person,
}

impl From<BoardChangeAuthor> for WireBoardChangeAuthor {
    fn from(author: BoardChangeAuthor) -> Self {
        match author {
            BoardChangeAuthor::Agent => WireBoardChangeAuthor::Agent,
            BoardChangeAuthor::Person => WireBoardChangeAuthor::Person,
        }
    }
}
