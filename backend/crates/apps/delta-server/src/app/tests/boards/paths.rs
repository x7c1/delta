//! Board paths that are refused before anything is opened or written.

use super::*;

#[tokio::test]
async fn each_path_rule_answers_400_naming_the_rule() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    let outside = tempfile::tempdir().unwrap();

    for (path, kind) in [
        (
            outside
                .path()
                .join("x.board.json")
                .to_string_lossy()
                .into_owned(),
            "absolute",
        ),
        ("../x.board.json".to_owned(), "dot_component"),
        ("docs/../x.board.json".to_owned(), "dot_component"),
        ("x.json".to_owned(), "not_board_file"),
    ] {
        let (status, body) = board(
            &state,
            &token,
            "POST",
            "/board/boards",
            Some(serde_json::json!({ "path": path, "title": "X" })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}");
        assert_eq!(body["code"], "board_path_invalid", "{path}");
        assert_eq!(body["kind"], kind, "{path}");
    }
    let (status, body) = board(
        &state,
        &token,
        "GET",
        "/board/board?path=..%2Fx.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["kind"], "dot_component");
    assert!(!outside.path().join("x.board.json").exists());
    assert!(!cwd.path().parent().unwrap().join("x.board.json").exists());
}

#[cfg(unix)]
#[tokio::test]
async fn a_path_through_a_symbolic_link_out_of_the_directory_is_refused() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    let outside = tempfile::tempdir().unwrap();
    board_file_at(outside.path(), "kept.board.json", "b-kept", "Kept");
    let kept_before = read(outside.path().join("kept.board.json"));
    std::os::unix::fs::symlink(outside.path(), cwd.path().join("link")).unwrap();

    let (status, body) = board(
        &state,
        &token,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": "link/new.board.json", "title": "New" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["kind"], "symbolic_link");
    assert!(!outside.path().join("new.board.json").exists());

    let (status, body) = board(
        &state,
        &token,
        "POST",
        "/board/board/ops?path=link/kept.board.json",
        Some(serde_json::json!({ "ops": [{ "op": "add-node", "label": "Intruder" }] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["kind"], "symbolic_link");
    assert_eq!(read(outside.path().join("kept.board.json")), kept_before);

    let (status, _) = board(
        &state,
        &token,
        "GET",
        "/board/board?path=link/kept.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // The listing does not follow the link either.
    let (_, listing) = board(&state, &token, "GET", "/board/boards", None).await;
    assert!(listed_paths(&listing).is_empty());
}
