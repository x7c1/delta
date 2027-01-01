//! A board, or a discussion on one, written or deleted through Delta.

use super::*;
use delta_usecase::BoardChangeAuthor;

#[test]
fn board_changed_serializes_with_the_path_revision_and_author() {
    for (author, wire) in [
        (BoardChangeAuthor::Agent, "agent"),
        (BoardChangeAuthor::Person, "person"),
    ] {
        assert_eq!(
            json(&WireSessionEvent::from(SessionEvent::BoardChanged {
                session_id: SessionId::from("sess-1"),
                path: "docs/orders.board.json".to_owned(),
                revision: "3f9a1c".to_owned(),
                author,
            })),
            serde_json::json!({
                "kind": "board_changed",
                "session_id": "sess-1",
                "path": "docs/orders.board.json",
                "revision": "3f9a1c",
                "author": wire,
            }),
        );
    }
}

#[test]
fn board_deleted_serializes_with_the_path_and_author() {
    assert_eq!(
        json(&WireSessionEvent::from(SessionEvent::BoardDeleted {
            session_id: SessionId::from("sess-1"),
            path: "docs/orders.board.json".to_owned(),
            author: BoardChangeAuthor::Person,
        })),
        serde_json::json!({
            "kind": "board_deleted",
            "session_id": "sess-1",
            "path": "docs/orders.board.json",
            "author": "person",
        }),
    );
}

#[test]
fn board_comments_changed_serializes_with_the_path_and_discussion() {
    assert_eq!(
        json(&WireSessionEvent::from(
            SessionEvent::BoardCommentsChanged {
                session_id: SessionId::from("sess-1"),
                path: "docs/orders.board.json".to_owned(),
                discussion_id: "t-9c0d1e2f".into(),
            }
        )),
        serde_json::json!({
            "kind": "board_comments_changed",
            "session_id": "sess-1",
            "path": "docs/orders.board.json",
            "discussion_id": "t-9c0d1e2f",
        }),
    );
}
