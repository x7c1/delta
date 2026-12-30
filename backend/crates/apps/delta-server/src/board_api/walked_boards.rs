//! The boards a listing found, before it is answered.

use delta_model::BoardId;
use delta_wire::board_api::{WireBoardEntry, WireBoardListResponse};

use super::board_revision::revision_of;

/// The board files a listing found under a working directory, sorted by
/// path, and whether its walk stopped at its cap (see `board_listing`).
#[derive(Debug)]
pub(super) struct WalkedBoards {
    pub(super) boards: Vec<WireBoardEntry>,
    pub(super) truncated: bool,
}

impl WalkedBoards {
    /// The ids of the readable boards listed, for recording that they were
    /// seen.
    pub(super) fn readable_ids(&self) -> Vec<BoardId> {
        self.boards
            .iter()
            .filter_map(|entry| match entry {
                WireBoardEntry::Readable { id, .. } => Some(BoardId::from(id.as_str())),
                WireBoardEntry::Unreadable { .. } => None,
            })
            .collect()
    }

    /// The listing as answered, with its version: the hex SHA-256 of the
    /// entries and `truncated` as JSON. Every field of every entry is in it,
    /// so the version changes exactly when what the listing says does, and
    /// two reads of an unchanged directory agree on it.
    pub(super) fn into_response(self) -> WireBoardListResponse {
        let said = serde_json::to_string(&(&self.boards, self.truncated))
            .expect("a board listing serializes, as its response does");
        WireBoardListResponse {
            version: revision_of(&said),
            boards: self.boards,
            truncated: self.truncated,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn readable(path: &str, title: &str) -> WireBoardEntry {
        WireBoardEntry::Readable {
            path: path.to_owned(),
            id: format!("id-{path}"),
            title: title.to_owned(),
        }
    }

    fn version(boards: Vec<WireBoardEntry>, truncated: bool) -> String {
        WalkedBoards { boards, truncated }.into_response().version
    }

    #[test]
    fn the_version_follows_what_the_listing_says() {
        let base = version(vec![readable("a.board.json", "A")], false);
        assert_eq!(base, version(vec![readable("a.board.json", "A")], false));
        assert_ne!(base, version(vec![readable("b.board.json", "A")], false));
        assert_ne!(base, version(vec![readable("a.board.json", "B")], false));
        assert_ne!(base, version(vec![readable("a.board.json", "A")], true));
        assert_ne!(base, version(vec![], false));
    }

    #[test]
    fn only_readable_boards_have_ids_to_record() {
        let walked = WalkedBoards {
            boards: vec![
                readable("a.board.json", "A"),
                WireBoardEntry::Unreadable {
                    path: "b.board.json".to_owned(),
                    kind: "invalid_json".to_owned(),
                    error: "not valid JSON".to_owned(),
                    found_version: None,
                },
            ],
            truncated: false,
        };
        assert_eq!(walked.readable_ids(), [BoardId::from("id-a.board.json")]);
    }
}
