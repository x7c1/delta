//! The two board APIs — the agent's `/board/*` and the browser's
//! `/api/sessions/{id}/board` — behind one type, for the tests that run
//! against both.

use super::*;

/// One of the two board APIs: where it reads a board, and the header that
/// opens it.
pub(super) struct Surface {
    pub(super) base: &'static str,
    pub(super) authorization: String,
}

/// A session working in `cwd`, and both APIs onto its boards.
pub(super) async fn surfaces(state: &AppState, cwd: &Path) -> [Surface; 2] {
    let token = session_in(state, "sess-a", cwd).await;
    [
        Surface {
            base: "/board/board",
            authorization: format!("Bearer {token}"),
        },
        Surface {
            base: "/api/sessions/sess-a/board",
            authorization: bearer(),
        },
    ]
}

impl Surface {
    pub(super) async fn apply(
        &self,
        state: &AppState,
        ops: serde_json::Value,
    ) -> (StatusCode, serde_json::Value) {
        let uri = format!("{}/ops?path=a.board.json", self.base);
        let body = Some(serde_json::json!({ "ops": ops }));
        send(state, Some(&self.authorization), "POST", &uri, body).await
    }

    pub(super) async fn read(&self, state: &AppState) -> serde_json::Value {
        let uri = format!("{}?path=a.board.json", self.base);
        let (status, body) = send(state, Some(&self.authorization), "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["board"].clone()
    }
}
