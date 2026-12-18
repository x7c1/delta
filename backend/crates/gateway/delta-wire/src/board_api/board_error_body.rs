//! The JSON body of a board API error.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

/// The JSON body of a board API error: the server's error shape
/// ([`WireErrorBody`](crate::rest::WireErrorBody): a readable `error` and a
/// stable `code`) with the details a board failure carries.
///
/// - `kind` names the rule broken or why a file could not be read — a path
///   rule (`absolute`, `symbolic_link`, …), a read problem (`invalid_json`,
///   `unsupported_version`, …) or a board rule (`unknown_node`, …). The board
///   API guide lists them.
/// - `index` is the position, in the batch, of the operation that failed.
/// - `found_version` is the format version a file declares when `kind` is
///   `unsupported_version`.
///
/// Each detail is omitted when it does not apply.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(rename = "BoardErrorBody")]
pub struct WireBoardErrorBody {
    pub error: String,
    pub code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub index: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional, type = "unknown")]
    pub found_version: Option<Value>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn details_are_omitted_when_absent() {
        let body = WireBoardErrorBody {
            error: "no board at a.board.json".to_owned(),
            code: "board_not_found".to_owned(),
            kind: None,
            index: None,
            found_version: None,
        };
        assert_eq!(
            serde_json::to_value(body).unwrap(),
            serde_json::json!({ "error": "no board at a.board.json", "code": "board_not_found" }),
        );
    }
}
