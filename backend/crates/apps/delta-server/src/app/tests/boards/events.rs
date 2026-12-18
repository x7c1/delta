//! The `board_changed` event a write through the board API sends.

use super::*;
use delta_usecase::SessionEvent;
use tokio::sync::broadcast::error::TryRecvError;
use tokio::sync::broadcast::Receiver;

/// The board events received so far, leaving none behind.
fn board_events(events: &mut Receiver<SessionEvent>) -> Vec<SessionEvent> {
    let mut received = Vec::new();
    loop {
        match events.try_recv() {
            Ok(event @ SessionEvent::BoardChanged { .. }) => received.push(event),
            Ok(_) => {}
            Err(TryRecvError::Empty) => return received,
            Err(err) => panic!("the event stream failed: {err}"),
        }
    }
}

#[tokio::test]
async fn creating_and_changing_a_board_each_send_board_changed_with_the_new_revision() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    std::fs::create_dir(cwd.path().join("docs")).unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    let mut events = state.subscribe();

    let (status, _) = board(
        &state,
        &token,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": "docs/a.board.json", "title": "A" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let created_revision = revision_of(&read(cwd.path().join("docs/a.board.json")));
    assert_eq!(
        board_events(&mut events),
        [SessionEvent::BoardChanged {
            session_id: SessionId::from("sess-a"),
            path: "docs/a.board.json".to_owned(),
            revision: created_revision.clone(),
        }],
    );

    let (status, changed) = board(
        &state,
        &token,
        "POST",
        "/board/board/ops?path=docs/a.board.json",
        Some(serde_json::json!({ "ops": [{ "op": "add-node", "id": "n", "label": "N" }] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let changed_revision = revision_of(&read(cwd.path().join("docs/a.board.json")));
    assert_ne!(changed_revision, created_revision);
    assert_eq!(changed["revision"], changed_revision.as_str());
    assert_eq!(
        board_events(&mut events),
        [SessionEvent::BoardChanged {
            session_id: SessionId::from("sess-a"),
            path: "docs/a.board.json".to_owned(),
            revision: changed_revision,
        }],
    );
}

#[tokio::test]
async fn a_refused_request_sends_no_event() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    let mut events = state.subscribe();

    // A batch refused at its second operation writes nothing and says nothing.
    let (status, _) = board(
        &state,
        &token,
        "POST",
        "/board/board/ops?path=a.board.json",
        Some(serde_json::json!({ "ops": [
            { "op": "add-node", "id": "x", "label": "X" },
            { "op": "add-edge", "from": "x", "to": "ghost" },
        ] })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    // A create refused because the file exists.
    let (status, _) = board(
        &state,
        &token,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": "a.board.json", "title": "Again" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    // A path that breaks a rule.
    let (status, _) = board(
        &state,
        &token,
        "POST",
        "/board/board/ops?path=..%2Fa.board.json",
        Some(serde_json::json!({ "ops": [] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    assert_eq!(board_events(&mut events), []);
}
