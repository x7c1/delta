//! Response body for `GET /api/open-path`.

use serde::Serialize;
use ts_rs::TS;

/// Response body for `GET /api/open-path`: whether `POST` would open the path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "OpenablePathResponse")]
pub struct WireOpenablePathResponse {
    /// `false` when nothing is there, or opening it could run it.
    pub openable: bool,
}
