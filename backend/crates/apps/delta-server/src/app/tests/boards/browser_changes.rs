//! The browser's change of a session's board:
//! `POST /api/sessions/{id}/board/ops`.

use super::*;

/// A batch of operations as a request body.
fn ops(ops: serde_json::Value) -> Option<serde_json::Value> {
    Some(serde_json::json!({ "ops": ops }))
}

#[tokio::test]
async fn the_browser_changes_a_sessions_board_with_the_bearer_token() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    std::fs::create_dir(cwd.path().join("docs")).unwrap();
    session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "docs/orders.board.json", "b-o", "Orders");

    let (status, changed) = send(
        &state,
        Some(&bearer()),
        "POST",
        "/api/sessions/sess-a/board/ops?path=docs/orders.board.json",
        ops(serde_json::json!([
            { "op": "add-node", "id": "customer", "label": "Customer" },
            { "op": "add-node", "id": "order", "label": "Order" },
            { "op": "add-edge", "from": "customer", "to": "order", "label": "places" },
        ])),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let applied = changed["applied"].as_array().unwrap();
    assert_eq!(applied.len(), 3);
    assert_eq!(
        applied[0],
        serde_json::json!({ "kind": "node-added", "id": "customer" })
    );
    assert_eq!(applied[2]["kind"], "edge-added");

    let text = read(cwd.path().join("docs/orders.board.json"));
    assert_eq!(changed["revision"], revision_of(&text));
    let on_disk = board_file::parse(&text).unwrap();
    assert_eq!(on_disk.nodes.len(), 2);
    assert_eq!(
        serde_json::to_value(delta_wire::board_api::WireBoard::from(&on_disk)).unwrap(),
        changed["board"],
        "the file holds exactly the board the response returned",
    );
}

#[tokio::test]
async fn the_browsers_change_is_refused_as_the_agents_is() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    let before = read(cwd.path().join("a.board.json"));
    let post = |authorization: String, uri: String, body: Option<serde_json::Value>| {
        let state = state.clone();
        async move { send(&state, Some(&authorization), "POST", &uri, body).await }
    };

    // A board token is not the browser's credential.
    let (status, _) = post(
        format!("Bearer {token}"),
        "/api/sessions/sess-a/board/ops?path=a.board.json".to_owned(),
        ops(serde_json::json!([{ "op": "add-node", "label": "X" }])),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, body) = post(
        bearer(),
        "/api/sessions/sess-none/board/ops?path=a.board.json".to_owned(),
        ops(serde_json::json!([])),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["code"], "session_not_found");

    for (path, kind) in [
        ("..%2Fa.board.json", "dot_component"),
        ("%2Ftmp%2Fa.board.json", "absolute"),
    ] {
        let (status, body) = post(
            bearer(),
            format!("/api/sessions/sess-a/board/ops?path={path}"),
            ops(serde_json::json!([])),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}");
        assert_eq!(body["code"], "board_path_invalid", "{path}");
        assert_eq!(body["kind"], kind, "{path}");
    }

    let (status, body) = post(
        bearer(),
        "/api/sessions/sess-a/board/ops?path=none.board.json".to_owned(),
        ops(serde_json::json!([])),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["code"], "board_not_found");
    assert!(!cwd.path().join("none.board.json").exists());

    // The second operation names a node that does not exist.
    let (status, body) = post(
        bearer(),
        "/api/sessions/sess-a/board/ops?path=a.board.json".to_owned(),
        ops(serde_json::json!([
            { "op": "add-node", "id": "x", "label": "X" },
            { "op": "add-edge", "from": "x", "to": "ghost" },
        ])),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["code"], "board_ops_refused");
    assert_eq!(body["index"], 1);
    assert_eq!(body["kind"], "unknown_node");
    assert_eq!(read(cwd.path().join("a.board.json")), before);

    // And the agent's board route still refuses the bearer token.
    let (status, _) = post(
        bearer(),
        "/board/board/ops?path=a.board.json".to_owned(),
        ops(serde_json::json!([{ "op": "add-node", "label": "X" }])),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(read(cwd.path().join("a.board.json")), before);
}
