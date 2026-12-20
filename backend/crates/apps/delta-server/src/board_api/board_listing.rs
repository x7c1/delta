//! Finding the board files under a working directory.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use delta_wire::board_api::{WireBoardEntry, WireBoardListResponse};

use super::board_path::BOARD_FILE_SUFFIX;
use super::board_presence::BoardPresence;
use super::board_target::locate;
use super::read_problem::ReadProblem;
use super::{BoardApiError, BoardPath, PathRule};

/// How many directory entries a listing reads before it stops, so a huge tree
/// cannot stall the server.
pub(super) const MAX_LISTED_ENTRIES: usize = 10_000;

/// Directories never descended into, besides hidden ones: they hold
/// dependencies and build output, not the user's boards, and are often huge.
const SKIPPED_DIRECTORIES: &[&str] = &["node_modules", "target"];

/// The board files under `root`, sorted by path, each with its id and title or
/// why it cannot be read.
///
/// Skips hidden directories and [`SKIPPED_DIRECTORIES`], never follows a
/// symbolic link (to a file or a directory), skips names that are not UTF-8,
/// and stops after [`MAX_LISTED_ENTRIES`] directory entries, saying so in
/// `truncated`. A subdirectory that cannot be read is skipped with a warning;
/// only `root` itself failing fails the listing.
pub(super) fn list(root: &Path) -> Result<WireBoardListResponse, BoardApiError> {
    let mut boards = Vec::new();
    let mut seen = 0;
    let mut truncated = false;
    // Directories still to read, relative to `root` with `/` separators; `""`
    // is `root` itself.
    let mut pending = vec![String::new()];
    'walk: while let Some(dir) = pending.pop() {
        let absolute = root.join(&dir);
        let entries = match fs::read_dir(&absolute) {
            Ok(entries) => entries,
            Err(source) if dir.is_empty() => {
                return Err(BoardApiError::Io {
                    path: absolute,
                    source,
                })
            }
            Err(err) => {
                tracing::warn!(path = %absolute.display(), error = %err, "skipped a directory the board listing cannot read");
                continue;
            }
        };
        for entry in entries {
            if seen == MAX_LISTED_ENTRIES {
                truncated = true;
                break 'walk;
            }
            seen += 1;
            let entry = match entry {
                Ok(entry) => entry,
                Err(err) => {
                    tracing::warn!(path = %absolute.display(), error = %err, "skipped an entry the board listing cannot read");
                    continue;
                }
            };
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            // The entry's own type: a symbolic link reports as one, not as
            // what it points to.
            let file_type = match entry.file_type() {
                Ok(file_type) => file_type,
                Err(err) => {
                    tracing::warn!(path = %entry.path().display(), error = %err, "skipped an entry the board listing cannot read");
                    continue;
                }
            };
            let relative = if dir.is_empty() {
                name.clone()
            } else {
                format!("{dir}/{name}")
            };
            if file_type.is_dir() {
                if !name.starts_with('.') && !SKIPPED_DIRECTORIES.contains(&name.as_str()) {
                    pending.push(relative);
                }
            } else if file_type.is_file() && name.ends_with(BOARD_FILE_SUFFIX) {
                boards.push(entry_for(root, relative));
            }
        }
    }
    boards.sort_by(|a, b| entry_path(a).cmp(entry_path(b)));
    Ok(WireBoardListResponse { boards, truncated })
}

/// Add to `listing` the boards Delta created below `root` (`recorded`, paths
/// relative to `root`) that its walk did not list, keeping it sorted by path,
/// and answer the recorded paths that are no longer a regular board file, for
/// the caller to forget.
///
/// A recorded board is listed only where a regular file is at its path, found
/// without following a symbolic link anywhere on the way, as the walk finds
/// one, and is read and reported as the walk reports a board. One the walk
/// listed already is left as it is, so no board is listed twice. A path whose
/// file is gone, is not a regular file, or lies past a symbolic link is not
/// listed and is answered as gone; one that cannot be checked (an I/O error)
/// is skipped with a warning and kept. The added boards count neither toward
/// [`MAX_LISTED_ENTRIES`] nor toward `truncated`.
pub(super) fn add_recorded(
    root: &Path,
    listing: &mut WireBoardListResponse,
    recorded: Vec<String>,
) -> Vec<String> {
    let walked: HashSet<String> = listing
        .boards
        .iter()
        .map(|entry| entry_path(entry).to_owned())
        .collect();
    let mut gone = Vec::new();
    let mut added = false;
    for relative in recorded {
        if walked.contains(&relative) {
            continue;
        }
        let Ok(path) = BoardPath::parse(&relative) else {
            gone.push(relative);
            continue;
        };
        match locate(root, &path) {
            Ok(BoardPresence::File) => {
                listing.boards.push(entry_for(root, relative));
                added = true;
            }
            Ok(BoardPresence::NotAFile | BoardPresence::Missing { .. })
            | Err(BoardApiError::Path(PathRule::SymbolicLink)) => gone.push(relative),
            Err(err) => {
                tracing::warn!(root = %root.display(), path = %relative, error = ?err, "skipped a board Delta created that the board listing cannot check");
            }
        }
    }
    if added {
        listing
            .boards
            .sort_by(|a, b| entry_path(a).cmp(entry_path(b)));
    }
    gone
}

/// The listing entry of the board file at `relative` below `root`.
fn entry_for(root: &Path, relative: String) -> WireBoardEntry {
    match board_file::read(root.join(&relative)) {
        Ok(board) => WireBoardEntry::Readable {
            path: relative,
            id: board.id.0,
            title: board.title,
        },
        Err(err) => {
            let problem = ReadProblem::of(&err);
            WireBoardEntry::Unreadable {
                path: relative,
                kind: problem.kind.to_owned(),
                error: problem.message,
                found_version: problem.found_version,
            }
        }
    }
}

fn entry_path(entry: &WireBoardEntry) -> &str {
    match entry {
        WireBoardEntry::Readable { path, .. } | WireBoardEntry::Unreadable { path, .. } => path,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stops_after_the_entry_cap_and_says_so() {
        let root = tempfile::tempdir().unwrap();
        for i in 0..MAX_LISTED_ENTRIES {
            fs::write(root.path().join(format!("f{i}.txt")), "").unwrap();
        }
        fs::write(root.path().join("last.board.json"), "{}").unwrap();

        let listing = list(root.path()).unwrap();
        assert!(listing.truncated);
        assert!(listing.boards.len() <= 1);
    }

    #[test]
    fn a_tree_under_the_cap_is_not_truncated() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("a.board.json"), "{}").unwrap();
        let listing = list(root.path()).unwrap();
        assert!(!listing.truncated);
        assert_eq!(listing.boards.len(), 1);
    }
}
