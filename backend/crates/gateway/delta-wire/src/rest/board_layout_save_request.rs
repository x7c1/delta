//! Request body for `PUT /api/boards/{board_id}/layout`.

use serde::Deserialize;
use serde_json::Value;
use ts_rs::TS;

/// Request body for `PUT /api/boards/{board_id}/layout`: the layout the board
/// pane drew the board with, to keep in place of any kept before.
///
/// Opaque to the server. `engine` names the layout that produced it (a short
/// non-blank string); `layout` must be a JSON object of at most 256 KiB of
/// JSON text. `layout` is read as any JSON value so that a non-object is
/// refused with the server's error body rather than as a malformed request.
#[derive(Debug, Clone, PartialEq, Deserialize, TS)]
#[ts(rename = "SaveBoardLayoutRequest")]
pub struct WireSaveBoardLayoutRequest {
    pub engine: String,
    #[ts(type = "Record<string, unknown>")]
    pub layout: Value,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_fields_are_required() {
        let req: WireSaveBoardLayoutRequest =
            serde_json::from_str(r#"{"engine":"elk-layered/1","layout":{"nodes":{}}}"#).unwrap();
        assert_eq!(req.engine, "elk-layered/1");
        assert_eq!(req.layout, serde_json::json!({ "nodes": {} }));

        assert!(serde_json::from_str::<WireSaveBoardLayoutRequest>(r#"{"layout":{}}"#).is_err());
        assert!(serde_json::from_str::<WireSaveBoardLayoutRequest>(
            r#"{"engine":"elk-layered/1"}"#
        )
        .is_err());
    }
}
