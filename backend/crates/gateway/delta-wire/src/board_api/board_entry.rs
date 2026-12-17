//! One board file of a listing.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

/// One board file found under the session's working directory, internally
/// tagged by `state`. `path` is relative to the working directory, with `/`
/// separators.
///
/// - `{"state": "readable", "path", "id", "title"}` — the file is a board this
///   server can read.
/// - `{"state": "unreadable", "path", "kind", "error", "found_version"?}` —
///   it is not, and `kind` says why (the kinds are listed in the board API
///   guide); `error` is a readable message. `found_version` is the format
///   version the file declares, given only when `kind` is
///   `unsupported_version`: such a board was written by a newer Delta.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "state", rename_all = "snake_case")]
#[ts(rename = "BoardEntry")]
pub enum WireBoardEntry {
    Readable {
        path: String,
        id: String,
        title: String,
    },
    Unreadable {
        path: String,
        kind: String,
        error: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional, type = "unknown")]
        found_version: Option<Value>,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn found_version_is_omitted_when_absent() {
        let entry = WireBoardEntry::Unreadable {
            path: "a.board.json".to_owned(),
            kind: "invalid_json".to_owned(),
            error: "not valid JSON".to_owned(),
            found_version: None,
        };
        assert_eq!(
            serde_json::to_value(entry).unwrap(),
            serde_json::json!({
                "state": "unreadable",
                "path": "a.board.json",
                "kind": "invalid_json",
                "error": "not valid JSON",
            }),
        );
    }
}
