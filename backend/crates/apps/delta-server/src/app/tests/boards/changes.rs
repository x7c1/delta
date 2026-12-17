//! Creating, reading and changing a board, and the refusals that leave the
//! file as it was.

use super::*;

#[tokio::test]
async fn a_board_is_created_read_and_changed_and_the_file_is_its_rendering() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    std::fs::create_dir(cwd.path().join("docs")).unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;

    let (status, created) = board(
        &state,
        &token,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": "docs/orders.board.json", "title": "Orders" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id = created["id"].as_str().unwrap();
    assert!(id.starts_with("b-") && id.len() == 10, "minted id {id}");
    assert_eq!(created["title"], "Orders");

    let (status, read_back) = board(
        &state,
        &token,
        "GET",
        "/board/board?path=docs/orders.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(read_back["board"], created);
    assert_eq!(
        read_back["revision"],
        revision_of(&read(cwd.path().join("docs/orders.board.json"))),
        "a read answers the revision of the file it read",
    );

    let (status, changed) = board(
        &state,
        &token,
        "POST",
        "/board/board/ops?path=docs/orders.board.json",
        Some(serde_json::json!({ "ops": [
            { "op": "add-node", "id": "customer", "label": "Customer", "note": "buys" },
            { "op": "add-node", "id": "order", "label": "Order" },
            { "op": "add-edge", "from": "customer", "to": "order", "label": "places" },
        ] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let applied = changed["applied"].as_array().unwrap();
    assert_eq!(applied.len(), 3);
    assert_eq!(
        applied[0],
        serde_json::json!({ "kind": "node-added", "id": "customer" })
    );
    assert_eq!(
        applied[1],
        serde_json::json!({ "kind": "node-added", "id": "order" })
    );
    assert_eq!(applied[2]["kind"], "edge-added");
    let edge_id = applied[2]["id"].as_str().unwrap();
    assert!(edge_id.starts_with("e-"), "minted edge id {edge_id}");
    assert_eq!(changed["board"]["edges"][0]["id"], edge_id);

    let text = read(cwd.path().join("docs/orders.board.json"));
    assert_eq!(
        changed["revision"],
        revision_of(&text),
        "a change answers the revision of the file it wrote",
    );
    assert_ne!(changed["revision"], read_back["revision"]);
    let on_disk = board_file::parse(&text).unwrap();
    assert_eq!(text, board_file::render(&on_disk));
    assert_eq!(
        serde_json::to_value(delta_wire::board_api::WireBoard::from(&on_disk)).unwrap(),
        changed["board"],
        "the file holds exactly the board the response returned",
    );
}

#[tokio::test]
async fn missing_existing_refused_and_newer_boards_are_reported_and_left_alone() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    let before = read(cwd.path().join("a.board.json"));

    let (status, body) = board(
        &state,
        &token,
        "GET",
        "/board/board?path=none.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["code"], "board_not_found");
    let (status, _) = board(
        &state,
        &token,
        "POST",
        "/board/board/ops?path=none.board.json",
        Some(serde_json::json!({ "ops": [] })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, body) = board(
        &state,
        &token,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": "a.board.json", "title": "Again" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "board_exists");
    assert_eq!(read(cwd.path().join("a.board.json")), before);

    let (status, body) = board(
        &state,
        &token,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": "nowhere/b.board.json", "title": "B" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["code"], "board_parent_missing");

    let (status, body) = board(
        &state,
        &token,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": "blank.board.json", "title": "  " })),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(body["code"], "board_invalid");
    assert_eq!(body["kind"], "empty_text");
    assert!(!cwd.path().join("blank.board.json").exists());

    // The second operation names a node that does not exist.
    let (status, body) = board(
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
    assert_eq!(body["code"], "board_ops_refused");
    assert_eq!(body["index"], 1);
    assert_eq!(body["kind"], "unknown_node");
    assert_eq!(read(cwd.path().join("a.board.json")), before);

    let newer = "{\"delta-board\": 2, \"id\": \"b-n\", \"title\": \"N\", \"nodes\": [], \"edges\": [], \"layers\": []}\n";
    std::fs::write(cwd.path().join("newer.board.json"), newer).unwrap();
    for (method, uri, body) in [
        ("GET", "/board/board?path=newer.board.json", None),
        (
            "POST",
            "/board/board/ops?path=newer.board.json",
            Some(serde_json::json!({ "ops": [{ "op": "add-node", "label": "X" }] })),
        ),
    ] {
        let (status, body) = board(&state, &token, method, uri, body).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{method} {uri}");
        assert_eq!(body["code"], "board_unreadable");
        assert_eq!(body["kind"], "unsupported_version");
        assert_eq!(body["found_version"], 2);
    }
    assert_eq!(read(cwd.path().join("newer.board.json")), newer);
}

#[tokio::test]
async fn a_set_node_clears_a_note_on_null_and_keeps_it_when_missing() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    let ops = |ops: serde_json::Value| Some(serde_json::json!({ "ops": ops }));
    let uri = "/board/board/ops?path=a.board.json";

    board(
        &state,
        &token,
        "POST",
        uri,
        ops(serde_json::json!([
            { "op": "add-node", "id": "n", "label": "N", "note": "kept" },
        ])),
    )
    .await;
    let (_, kept) = board(
        &state,
        &token,
        "POST",
        uri,
        ops(serde_json::json!([
            { "op": "set-node", "id": "n", "label": "Renamed" },
        ])),
    )
    .await;
    assert_eq!(kept["board"]["nodes"][0]["note"], "kept");
    let (_, cleared) = board(
        &state,
        &token,
        "POST",
        uri,
        ops(serde_json::json!([
            { "op": "set-node", "id": "n", "note": null },
        ])),
    )
    .await;
    assert_eq!(
        cleared["board"]["nodes"][0]["note"],
        serde_json::Value::Null
    );
    assert_eq!(cleared["board"]["nodes"][0]["label"], "Renamed");

    // An unknown field is refused before anything is applied.
    let before = read(cwd.path().join("a.board.json"));
    let (status, _) = board(
        &state,
        &token,
        "POST",
        uri,
        ops(serde_json::json!([
            { "op": "add-node", "label": "X", "colour": "red" },
        ])),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(read(cwd.path().join("a.board.json")), before);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_batches_at_once_both_land() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    let uri = "/board/board/ops?path=a.board.json";
    let batch = |prefix: &str| {
        let ops: Vec<serde_json::Value> = (0..20)
            .map(|i| serde_json::json!({ "op": "add-node", "id": format!("{prefix}-{i}"), "label": "N" }))
            .collect();
        Some(serde_json::json!({ "ops": ops }))
    };

    let (first, second) = tokio::join!(
        board(&state, &token, "POST", uri, batch("first")),
        board(&state, &token, "POST", uri, batch("second")),
    );
    assert_eq!(first.0, StatusCode::OK);
    assert_eq!(second.0, StatusCode::OK);

    let on_disk = board_file::read(cwd.path().join("a.board.json")).unwrap();
    assert_eq!(on_disk.nodes.len(), 40, "neither batch was lost");
    for prefix in ["first", "second"] {
        assert!(on_disk
            .node(&format!("{prefix}-19").as_str().into())
            .is_some());
    }
}
