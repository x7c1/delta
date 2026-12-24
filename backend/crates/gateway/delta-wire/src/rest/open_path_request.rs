//! Request body for `POST /api/open-path`.

use serde::Deserialize;
use ts_rs::TS;

/// Request body for `POST /api/open-path`: open a file or directory a reply
/// names with the operating system's default application.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[ts(rename = "OpenPathRequest")]
pub struct WireOpenPathRequest {
    /// The path as the reply writes it: absolute, under `~/`, or relative to
    /// `base`, with or without a line number after it.
    pub path: String,
    /// The directory a relative `path` is taken from.
    #[serde(default)]
    pub base: Option<String>,
}
