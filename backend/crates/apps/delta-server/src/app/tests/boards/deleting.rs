//! Deleting a board file, by a person (`DELETE /api/sessions/{id}/board`) or
//! by the agent (`DELETE /board/board`): only the file goes, what the store
//! keeps by the board's id stays and is served again once the file is back,
//! and the `board_deleted` event is sent.

use delta_usecase::{BoardChangeAuthor, BoardLayoutStore, DiscussionStore, SessionEvent};
use tokio::sync::broadcast::error::TryRecvError;
use tokio::sync::broadcast::Receiver;

use super::comments::{listed_ids, Commented};
use super::*;

/// The `board_deleted` events received so far, leaving none behind.
fn deleted_events(events: &mut Receiver<SessionEvent>) -> Vec<SessionEvent> {
    let mut received = Vec::new();
    loop {
        match events.try_recv() {
            Ok(event @ SessionEvent::BoardDeleted { .. }) => received.push(event),
            Ok(_) => {}
            Err(TryRecvError::Empty) => return received,
            Err(err) => panic!("the event stream failed: {err}"),
        }
    }
}

fn deleted(path: &str, author: BoardChangeAuthor) -> SessionEvent {
    SessionEvent::BoardDeleted {
        session_id: SessionId::from("sess-a"),
        path: path.to_owned(),
        author,
    }
}

impl Commented {
    /// `DELETE /api/sessions/sess-a/board?path=<path>`, as the browser sends it.
    async fn person_deletes(&self, path: &str) -> (StatusCode, serde_json::Value) {
        let uri = format!("/api/sessions/sess-a/board?path={path}");
        send(&self.state, Some(&bearer()), "DELETE", &uri, None).await
    }

    /// Start a discussion on the node `api` as the agent, and keep a layout of
    /// the board, answering the discussion's id.
    async fn with_discussion_and_layout(&self) -> String {
        let (status, started) = self.start("node", "api", "Why here?").await;
        assert_eq!(status, StatusCode::OK, "{started}");
        let (status, body) = send(
            &self.state,
            Some(&bearer()),
            "PUT",
            "/api/boards/b-a/layout",
            Some(serde_json::json!({ "engine": "elk-layered/1", "layout": { "nodes": {} } })),
        )
        .await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
        started["id"].as_str().unwrap().to_owned()
    }

    /// Whether the store still keeps the discussion and the layout of `b-a`.
    async fn store_keeps(&self, discussion: &str) -> bool {
        let store = self.state.interactor().store();
        let discussion = store
            .discussion(&"b-a".into(), &discussion.into())
            .await
            .unwrap();
        let layout = store.board_layout(&"b-a".into()).await.unwrap();
        discussion.is_some() && layout.is_some()
    }
}

#[tokio::test]
async fn a_person_deletes_the_file_alone_and_the_panes_are_told() {
    let board = Commented::new().await;
    let discussion = board.with_discussion_and_layout().await;
    std::fs::write(board.cwd().join("notes.txt"), "kept").unwrap();
    let mut events = board.state.subscribe();

    let (status, body) = board.person_deletes("a.board.json").await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert_eq!(body, serde_json::Value::Null, "a delete answers no body");

    assert!(!board.cwd().join("a.board.json").exists());
    assert_eq!(read(board.cwd().join("notes.txt")), "kept");
    assert!(board.store_keeps(&discussion).await);
    assert_eq!(
        deleted_events(&mut events),
        [deleted("a.board.json", BoardChangeAuthor::Person)]
    );

    // The listing no longer has it, and a second delete finds nothing.
    let (status, listing) = send(
        &board.state,
        Some(&bearer()),
        "GET",
        "/api/sessions/sess-a/boards",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{listing}");
    assert!(listed_paths(&listing).is_empty(), "{listing}");
    let (status, _) = board.person_deletes("a.board.json").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(deleted_events(&mut events), []);
}

#[tokio::test]
async fn a_restored_file_brings_its_discussions_back() {
    let board = Commented::new().await;
    let discussion = board.with_discussion_and_layout().await;
    let text = read(board.cwd().join("a.board.json"));

    let (status, _) = board.person_deletes("a.board.json").await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = board
        .request("GET", "/board/board/discussions?path=a.board.json", None)
        .await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "no board, no discussions served"
    );

    // Restored as git would restore it: the same bytes at the same path.
    std::fs::write(board.cwd().join("a.board.json"), text).unwrap();
    let (status, listing) = board
        .request("GET", "/board/board/discussions?path=a.board.json", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{listing}");
    assert_eq!(listed_ids(&listing), [discussion.as_str()]);
    let (status, layout) = send(
        &board.state,
        Some(&bearer()),
        "GET",
        "/api/boards/b-a/layout",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{layout}");
}

#[tokio::test]
async fn the_agent_deletes_a_board_as_the_agent() {
    let board = Commented::new().await;
    let mut events = board.state.subscribe();
    let (status, body) = board
        .request("DELETE", "/board/board?path=a.board.json", None)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert!(!board.cwd().join("a.board.json").exists());
    assert_eq!(
        deleted_events(&mut events),
        [deleted("a.board.json", BoardChangeAuthor::Agent)]
    );
}

#[tokio::test]
async fn a_path_that_is_not_a_board_the_session_sees_is_refused_and_nothing_is_removed() {
    let board = Commented::new().await;
    let cwd = board.cwd();
    let outside = tempfile::tempdir().unwrap();
    std::fs::write(outside.path().join("x.board.json"), "{}").unwrap();
    std::os::unix::fs::symlink(outside.path(), cwd.join("link")).unwrap();
    std::os::unix::fs::symlink(
        outside.path().join("x.board.json"),
        cwd.join("l.board.json"),
    )
    .unwrap();
    std::fs::write(cwd.join("a.json"), "{}").unwrap();
    std::fs::create_dir(cwd.join("d.board.json")).unwrap();
    let mut events = board.state.subscribe();

    for (path, expected) in [
        ("a.json", StatusCode::BAD_REQUEST),
        ("../a.board.json", StatusCode::BAD_REQUEST),
        ("%2Fetc%2Fa.board.json", StatusCode::BAD_REQUEST),
        ("link/x.board.json", StatusCode::BAD_REQUEST),
        ("l.board.json", StatusCode::BAD_REQUEST),
        ("d.board.json", StatusCode::NOT_FOUND),
        ("missing.board.json", StatusCode::NOT_FOUND),
    ] {
        let (status, body) = board.person_deletes(path).await;
        assert_eq!(status, expected, "{path}: {body}");
        let (status, body) = board
            .request("DELETE", &format!("/board/board?path={path}"), None)
            .await;
        assert_eq!(status, expected, "{path}: {body}");
    }
    let (status, _) = send(
        &board.state,
        Some(&bearer()),
        "DELETE",
        "/api/sessions/sess-unknown/board?path=a.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = send(
        &board.state,
        None,
        "DELETE",
        "/api/sessions/sess-a/board?path=a.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    for kept in ["a.board.json", "a.json", "l.board.json"] {
        assert!(cwd.join(kept).symlink_metadata().is_ok(), "{kept} is kept");
    }
    assert!(cwd.join("d.board.json").is_dir());
    assert!(outside.path().join("x.board.json").exists());
    assert_eq!(deleted_events(&mut events), []);
}
