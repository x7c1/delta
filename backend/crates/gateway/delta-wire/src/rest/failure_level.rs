//! How bad a failure the browser reports is.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// How bad a failure the browser reports is, and so the level of its log line.
///
/// `error` is something that did not happen or could not be shown; `warning`
/// is something wrong that the page carried on from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename = "FailureLevel")]
pub enum WireFailureLevel {
    Error,
    Warning,
}
