//! A board written through the board API.

use super::*;

#[test]
fn board_changed_serializes_with_the_path_and_revision() {
    assert_eq!(
        json(&WireSessionEvent::from(SessionEvent::BoardChanged {
            session_id: SessionId::from("sess-1"),
            path: "docs/orders.board.json".to_owned(),
            revision: "3f9a1c".to_owned(),
        })),
        serde_json::json!({
            "kind": "board_changed",
            "session_id": "sess-1",
            "path": "docs/orders.board.json",
            "revision": "3f9a1c",
        }),
    );
}
