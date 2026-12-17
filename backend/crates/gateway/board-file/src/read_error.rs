//! What can go wrong reading a board file.

use std::path::PathBuf;

use thiserror::Error;

use crate::ParseError;

/// Why [`crate::read()`] could not produce a board.
#[derive(Debug, Error)]
pub enum ReadError {
    /// The file could not be opened or read.
    #[error("cannot read board file {}: {source}", path.display())]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },

    /// The file is larger than [`crate::MAX_FILE_BYTES`].
    #[error("board file {} is {size} bytes, more than the {limit} allowed", path.display())]
    TooLarge {
        path: PathBuf,
        size: u64,
        limit: u64,
    },

    /// The file is not UTF-8 text.
    #[error("board file {} is not UTF-8 text", path.display())]
    NotUtf8 {
        path: PathBuf,
        #[source]
        source: std::string::FromUtf8Error,
    },

    /// The file's text is not a usable board.
    #[error("cannot parse board file {}: {source}", path.display())]
    Parse {
        path: PathBuf,
        #[source]
        source: ParseError,
    },
}
