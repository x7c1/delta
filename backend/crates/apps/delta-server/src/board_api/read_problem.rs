//! Why a board file could not be read.

use board_file::{ParseError, ReadError};
use serde_json::Value;

/// Why a board file could not be read, in the terms the board API reports: a
/// stable `kind`, a message that names no absolute path, and, for a file of
/// another format version, the version it declares.
#[derive(Debug, Clone)]
pub(crate) struct ReadProblem {
    pub(super) kind: &'static str,
    pub(super) message: String,
    pub(super) found_version: Option<Value>,
}

impl ReadProblem {
    /// The problem `err` reports. An I/O failure is kind `io`; a caller that
    /// treats those differently (a missing file is a `404`, another failure a
    /// `500`) checks for [`ReadError::Io`] first.
    pub(super) fn of(err: &ReadError) -> Self {
        let problem = |kind, message: String| ReadProblem {
            kind,
            message,
            found_version: None,
        };
        match err {
            ReadError::Io { source, .. } => {
                problem("io", format!("cannot read the file: {source}"))
            }
            ReadError::TooLarge { size, limit, .. } => problem(
                "too_large",
                format!("the file is {size} bytes, more than the {limit} allowed"),
            ),
            ReadError::NotUtf8 { .. } => {
                problem("not_utf8", "the file is not UTF-8 text".to_owned())
            }
            ReadError::Parse { source, .. } => {
                let kind = match source {
                    ParseError::InvalidJson(_) => "invalid_json",
                    ParseError::NotAnObject => "not_an_object",
                    ParseError::MissingVersion => "missing_version",
                    ParseError::UnsupportedVersion { .. } => "unsupported_version",
                    ParseError::UnknownKey { .. } => "unknown_key",
                    ParseError::Malformed(_) => "malformed",
                    ParseError::InvalidBoard(_) => "invalid_board",
                };
                let found_version = match source {
                    ParseError::UnsupportedVersion { found } => Some(found.clone()),
                    _ => None,
                };
                ReadProblem {
                    kind,
                    message: source.to_string(),
                    found_version,
                }
            }
        }
    }
}
