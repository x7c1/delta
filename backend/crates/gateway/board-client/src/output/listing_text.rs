use delta_wire::board_api::{WireBoardEntry, WireBoardListResponse};

use crate::workspace::Workspace;

/// `list`: one line per board — its path relative to the current directory,
/// then its id and title, or why it cannot be read.
pub(crate) fn listing_text(listing: &WireBoardListResponse, workspace: &Workspace) -> String {
    let mut text = String::new();
    for entry in &listing.boards {
        let line = match entry {
            WireBoardEntry::Readable { path, id, title } => {
                format!("{}  {id}  {title}", workspace.display(path))
            }
            WireBoardEntry::Unreadable { path, error, .. } => {
                format!("{}  unreadable: {error}", workspace.display(path))
            }
        };
        text.push_str(&line);
        text.push('\n');
    }
    if listing.boards.is_empty() {
        text.push_str("no boards\n");
    }
    if listing.truncated {
        text.push_str(
            "the search stopped at its limit on directory entries; some boards may be missing\n",
        );
    }
    text
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    #[test]
    fn a_listing_shows_paths_from_the_current_directory() {
        let workspace = Workspace::new(Path::new("/repo/docs"), Path::new("/repo"));
        let listing = WireBoardListResponse {
            boards: vec![
                WireBoardEntry::Unreadable {
                    path: "broken.board.json".into(),
                    kind: "invalid_json".into(),
                    error: "not valid JSON".into(),
                    found_version: None,
                },
                WireBoardEntry::Readable {
                    path: "docs/orders.board.json".into(),
                    id: "b-1".into(),
                    title: "Orders".into(),
                },
            ],
            truncated: true,
            version: "v1".into(),
        };
        assert_eq!(
            listing_text(&listing, &workspace),
            "../broken.board.json  unreadable: not valid JSON\n\
             orders.board.json  b-1  Orders\n\
             the search stopped at its limit on directory entries; some boards may be missing\n"
        );
        let empty = WireBoardListResponse {
            boards: vec![],
            truncated: false,
            version: "v2".into(),
        };
        assert_eq!(listing_text(&empty, &workspace), "no boards\n");
    }
}
