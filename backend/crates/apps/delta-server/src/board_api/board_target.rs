//! Finding a board path on disk without following a symbolic link.

use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use delta_model::Board;

use super::board_presence::BoardPresence;
use super::board_revision::revision_of;
use super::{BoardApiError, BoardPath, PathRule};

/// What is at `path` below `root`, checked component by component from `root`
/// down with `symlink_metadata`, so that a symbolic link anywhere on the way is
/// refused rather than followed.
///
/// `root` itself is the session's working directory, already canonical, and is
/// not checked.
pub(super) fn locate(root: &Path, path: &BoardPath) -> Result<BoardPresence, BoardApiError> {
    let mut current = root.to_path_buf();
    let mut components = path.components().peekable();
    while let Some(component) = components.next() {
        let last = components.peek().is_none();
        current.push(component);
        let metadata = match fs::symlink_metadata(&current) {
            Ok(metadata) => metadata,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                return Ok(BoardPresence::Missing {
                    parent_exists: last,
                })
            }
            Err(source) => {
                return Err(BoardApiError::Io {
                    path: current,
                    source,
                })
            }
        };
        let file_type = metadata.file_type();
        if file_type.is_symlink() {
            return Err(BoardApiError::Path(PathRule::SymbolicLink));
        }
        if last {
            return Ok(if file_type.is_file() {
                BoardPresence::File
            } else {
                BoardPresence::NotAFile
            });
        }
        if !file_type.is_dir() {
            // A file where a directory is needed: nothing can be below it.
            return Ok(BoardPresence::Missing {
                parent_exists: false,
            });
        }
    }
    unreachable!("a board path has at least one component")
}

/// The board at `path` below `root`, with the revision of its file: `404`
/// unless a regular file is there.
pub(super) fn read_existing(
    root: &Path,
    path: &BoardPath,
) -> Result<(Board, String), BoardApiError> {
    match locate(root, path)? {
        BoardPresence::File => {}
        BoardPresence::NotAFile => {
            return Err(BoardApiError::NotFound {
                path: path.clone(),
                detail: "it is not a regular file",
            })
        }
        BoardPresence::Missing { .. } => {
            return Err(BoardApiError::NotFound {
                path: path.clone(),
                detail: "no file is there",
            })
        }
    }
    let (board, text) = board_file::read_with_text(root.join(path.as_str()))
        .map_err(|err| BoardApiError::from_read(path, err))?;
    Ok((board, revision_of(&text)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn path(raw: &str) -> BoardPath {
        BoardPath::parse(raw).unwrap()
    }

    #[test]
    fn tells_a_file_a_missing_file_and_a_missing_directory_apart() {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("docs")).unwrap();
        fs::write(root.path().join("docs/a.board.json"), "{}").unwrap();
        fs::create_dir(root.path().join("docs/d.board.json")).unwrap();

        let at = |raw| locate(root.path(), &path(raw)).unwrap();
        assert!(matches!(at("docs/a.board.json"), BoardPresence::File));
        assert!(matches!(at("docs/d.board.json"), BoardPresence::NotAFile));
        assert!(matches!(
            at("docs/b.board.json"),
            BoardPresence::Missing {
                parent_exists: true
            }
        ));
        assert!(matches!(
            at("nowhere/b.board.json"),
            BoardPresence::Missing {
                parent_exists: false
            }
        ));
        assert!(matches!(
            at("docs/a.board.json/b.board.json"),
            BoardPresence::Missing {
                parent_exists: false
            }
        ));
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_symbolic_link_on_the_way_or_at_the_end() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("a.board.json"), "{}").unwrap();
        std::os::unix::fs::symlink(outside.path(), root.path().join("link")).unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("a.board.json"),
            root.path().join("file.board.json"),
        )
        .unwrap();

        for raw in [
            "link/a.board.json",
            "link/new.board.json",
            "file.board.json",
        ] {
            assert!(matches!(
                locate(root.path(), &path(raw)),
                Err(BoardApiError::Path(PathRule::SymbolicLink))
            ));
        }
    }
}
