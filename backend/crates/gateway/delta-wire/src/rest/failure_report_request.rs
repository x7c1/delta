//! Request body for `POST /api/failure-reports`.

use serde::Deserialize;
use serde_json::{Map, Value};
use ts_rs::TS;

use super::WireFailureLevel;

/// Request body for `POST /api/failure-reports`: one failure in the page, for
/// the server's log.
///
/// The page leaves out what may be content (see "Log hygiene" in
/// `docs/guides/security.md`); the server cuts every text to a length of its
/// own, whatever the page sent.
///
/// - `operation` is the fixed name of what was being done (`board.layout`,
///   `region.terminal`).
/// - `message` is the error's name and message.
/// - `stack` and `component_stack` are the JavaScript stack's frames and
///   React's component stack.
/// - `cause` is what caused the error: its name, message and stack.
/// - `details` are short facts about the failure, such as a board's path.
/// - `page_build` is the version string the page was built as, in the form
///   `GET /api/version` answers.
/// - `count` is how many times the failure happened since the page last
///   reported it.
#[derive(Debug, Clone, PartialEq, Deserialize, TS)]
#[ts(rename = "FailureReportRequest")]
pub struct WireFailureReportRequest {
    pub level: WireFailureLevel,
    pub operation: String,
    pub message: String,
    pub stack: Option<String>,
    pub component_stack: Option<String>,
    pub cause: Option<String>,
    #[ts(type = "Record<string, string | number | boolean | null>")]
    pub details: Map<String, Value>,
    pub page_build: String,
    pub count: u32,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_optional_texts_may_be_null() {
        let request: WireFailureReportRequest = serde_json::from_value(serde_json::json!({
            "level": "warning",
            "operation": "board.edit",
            "message": "Error: refused",
            "stack": null,
            "component_stack": null,
            "cause": null,
            "details": { "path": "a.board.json" },
            "page_build": "v0.6.0",
            "count": 1,
        }))
        .unwrap();
        assert_eq!(request.level, WireFailureLevel::Warning);
        assert_eq!(request.stack, None);
        assert_eq!(request.details["path"], "a.board.json");
    }
}
