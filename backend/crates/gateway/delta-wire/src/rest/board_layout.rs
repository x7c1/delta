//! The kept layout of one board.

use delta_usecase::BoardLayout;
use serde::Serialize;
use serde_json::{Map, Value};
use ts_rs::TS;

/// Response for `GET /api/boards/{board_id}/layout`: the layout the board pane
/// last saved for the board, as it saved it.
///
/// `engine` and `layout` are the pane's own: the server returns them as they
/// were saved and never reads them. `layout` is always a JSON object.
#[derive(Debug, Clone, PartialEq, Serialize, TS)]
#[ts(rename = "BoardLayout")]
pub struct WireBoardLayout {
    pub engine: String,
    #[ts(type = "Record<string, unknown>")]
    pub layout: Map<String, Value>,
    /// When the layout was saved (ISO-8601, UTC).
    pub updated_at: String,
}

impl TryFrom<BoardLayout> for WireBoardLayout {
    type Error = serde_json::Error;

    /// Fails only when the kept text is not a JSON object, which the store's
    /// own check rules out.
    fn try_from(kept: BoardLayout) -> Result<Self, Self::Error> {
        Ok(WireBoardLayout {
            engine: kept.engine,
            layout: serde_json::from_str(&kept.layout)?,
            updated_at: kept.updated_at,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_kept_text_crosses_the_wire_as_an_object() {
        let wire = WireBoardLayout::try_from(BoardLayout {
            engine: "elk-layered/1".to_owned(),
            layout: r#"{"nodes":{"n-1":[1,2]}}"#.to_owned(),
            updated_at: "2026-01-01T00:00:00Z".to_owned(),
        })
        .unwrap();
        assert_eq!(
            serde_json::to_value(wire).unwrap(),
            serde_json::json!({
                "engine": "elk-layered/1",
                "layout": { "nodes": { "n-1": [1, 2] } },
                "updated_at": "2026-01-01T00:00:00Z",
            })
        );
    }

    #[test]
    fn kept_text_that_is_not_an_object_does_not_convert() {
        let kept = BoardLayout {
            engine: "elk-layered/1".to_owned(),
            layout: "[]".to_owned(),
            updated_at: "2026-01-01T00:00:00Z".to_owned(),
        };
        assert!(WireBoardLayout::try_from(kept).is_err());
    }
}
