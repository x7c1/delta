//! What can go wrong parsing the text of a board file.

use delta_model::BoardError;
use thiserror::Error;

/// Why a text is not a board file this version of Delta can use.
#[derive(Debug, Error)]
pub enum ParseError {
    /// The text is not JSON.
    #[error("not valid JSON: {0}")]
    InvalidJson(#[source] serde_json::Error),

    /// The JSON is not an object.
    #[error("a board file is a JSON object")]
    NotAnObject,

    /// The object has no `"delta-board"` key, so it is not a board file.
    #[error("no \"delta-board\" format version")]
    MissingVersion,

    /// The file is of a format version other than
    /// [`crate::FORMAT_VERSION`]. `found` is the version value as given, so a
    /// caller can show such a board read-only instead of overwriting it.
    #[error("unsupported board format version {found}")]
    UnsupportedVersion { found: serde_json::Value },

    /// An object has a key this format version does not define. `location` is
    /// `board`, `nodes[i]` or `edges[i]`.
    #[error("unknown key {key:?} in {location}")]
    UnknownKey { location: String, key: String },

    /// A key is missing, given twice, or holds a value of the wrong type.
    #[error("malformed board: {0}")]
    Malformed(#[source] serde_json::Error),

    /// The board breaks a rule of the model (a dangling edge, a bad id, ...).
    #[error("invalid board: {0}")]
    InvalidBoard(#[source] BoardError),
}
