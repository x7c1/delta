//! Request body for `POST /board/boards`.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Request body for `POST /board/boards`: create an empty board.
///
/// `path` is the new file's path relative to the session's working directory,
/// ending in `.board.json`; `title` is the board's one-line title. The id is
/// minted by the server. Unknown fields are refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(rename = "CreateBoardRequest")]
pub struct WireCreateBoardRequest {
    pub path: String,
    pub title: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_fields_are_required_and_no_other_is_taken() {
        let req: WireCreateBoardRequest =
            serde_json::from_str(r#"{"path":"docs/orders.board.json","title":"Orders"}"#).unwrap();
        assert_eq!(req.path, "docs/orders.board.json");
        assert_eq!(req.title, "Orders");
        assert!(
            serde_json::from_str::<WireCreateBoardRequest>(r#"{"path":"a.board.json"}"#).is_err()
        );
        assert!(serde_json::from_str::<WireCreateBoardRequest>(
            r#"{"path":"a.board.json","title":"A","id":"b-1"}"#
        )
        .is_err());
    }
}
