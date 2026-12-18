//! Writing a board to a path.

use std::fs::{self, File, Metadata};
use std::io::{self, Write};
use std::path::Path;

use delta_model::Board;

use crate::{render, WriteError};

/// Writes `board` to `path` atomically: the text goes to a temporary file in
/// the same directory, which is then renamed over `path`, so a reader sees
/// either the old file or the new one, never half of one.
///
/// Refuses when `path` is a symbolic link, so a link planted in the
/// repository cannot point the write at a file outside it. An existing file
/// keeps its permissions; a new one is created readable by everyone and
/// writable by its owner.
///
/// Answers the text written, which is [`render()`] of `board`.
pub fn write(path: impl AsRef<Path>, board: &Board) -> Result<String, WriteError> {
    let path = path.as_ref();
    let io = |source| WriteError::Io {
        path: path.to_owned(),
        source,
    };

    let existing = match fs::symlink_metadata(path) {
        Ok(metadata) => Some(metadata),
        Err(err) if err.kind() == io::ErrorKind::NotFound => None,
        Err(err) => return Err(io(err)),
    };
    if existing
        .as_ref()
        .is_some_and(|metadata| metadata.file_type().is_symlink())
    {
        return Err(WriteError::SymbolicLink {
            path: path.to_owned(),
        });
    }

    let dir = match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        _ => Path::new("."),
    };
    let mut temp = tempfile::Builder::new()
        .prefix(".board-")
        .suffix(".tmp")
        .tempfile_in(dir)
        .map_err(io)?;
    let text = render(board);
    temp.write_all(text.as_bytes()).map_err(io)?;
    set_permissions(temp.as_file(), existing.as_ref()).map_err(io)?;
    temp.as_file().sync_all().map_err(io)?;
    // A rename replaces whatever is at `path` itself, a link included, and
    // never writes through it.
    temp.persist(path).map_err(|err| io(err.error))?;
    Ok(text)
}

/// Gives the temporary file the permissions of the file it replaces, or
/// those of a new file, since a temporary file starts readable only by its
/// owner.
fn set_permissions(file: &File, existing: Option<&Metadata>) -> io::Result<()> {
    match existing {
        Some(metadata) => file.set_permissions(metadata.permissions()),
        None => new_file_permissions(file),
    }
}

#[cfg(unix)]
fn new_file_permissions(file: &File) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    file.set_permissions(fs::Permissions::from_mode(0o644))
}

#[cfg(not(unix))]
fn new_file_permissions(_file: &File) -> io::Result<()> {
    Ok(())
}
