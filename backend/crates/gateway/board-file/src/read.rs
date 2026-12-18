//! Reading a board from a path.

use std::fs::File;
use std::io::Read;
use std::path::Path;

use delta_model::Board;

use crate::{parse, ReadError};

/// The largest board file [`read`] accepts, in bytes.
pub const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;

/// Reads and parses the board file at `path`.
///
/// A file larger than [`MAX_FILE_BYTES`] is refused before it is read
/// whole.
pub fn read(path: impl AsRef<Path>) -> Result<Board, ReadError> {
    read_with_text(path).map(|(board, _)| board)
}

/// Reads and parses the board file at `path` like [`read`], and also answers
/// the text the board was parsed from, exactly as it was on disk — for a
/// caller that tells versions of the file apart by its bytes.
pub fn read_with_text(path: impl AsRef<Path>) -> Result<(Board, String), ReadError> {
    let path = path.as_ref();
    let io = |source| ReadError::Io {
        path: path.to_owned(),
        source,
    };
    let too_large = |size| ReadError::TooLarge {
        path: path.to_owned(),
        size,
        limit: MAX_FILE_BYTES,
    };

    let file = File::open(path).map_err(io)?;
    let size = file.metadata().map_err(io)?.len();
    if size > MAX_FILE_BYTES {
        return Err(too_large(size));
    }
    // Capped, in case the file grows between the size check and the read.
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(io)?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(too_large(bytes.len() as u64));
    }

    let text = String::from_utf8(bytes).map_err(|source| ReadError::NotUtf8 {
        path: path.to_owned(),
        source,
    })?;
    let board = parse(&text).map_err(|source| ReadError::Parse {
        path: path.to_owned(),
        source,
    })?;
    Ok((board, text))
}
