//! Which credentials open the board API, and which session's directory a
//! board token reaches.

use super::*;

#[tokio::test]
async fn board_routes_refuse_every_credential_but_a_live_board_token() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;

    let routes = [
        ("GET", "/board/boards", None),
        (
            "POST",
            "/board/boards",
            Some(serde_json::json!({ "path": "a.board.json", "title": "A" })),
        ),
        ("GET", "/board/board?path=a.board.json", None),
        (
            "POST",
            "/board/board/ops?path=a.board.json",
            Some(serde_json::json!({ "ops": [] })),
        ),
    ];
    for (method, uri, body) in &routes {
        for authorization in [
            None,
            Some("Bearer not-a-board-token".to_owned()),
            Some(bearer()),
        ] {
            let (status, _) =
                send(&state, authorization.as_deref(), method, uri, body.clone()).await;
            assert_eq!(
                status,
                StatusCode::UNAUTHORIZED,
                "{method} {uri} with {authorization:?}"
            );
        }
    }

    // The live token opens the board API...
    let (status, _) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    // ...and nothing under `/api/*`.
    let (status, _) = board(&state, &token, "GET", "/api/sessions", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = board(&state, &token, "GET", "/api/version", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Revoked, it opens nothing.
    state.board_tokens().revoke(&SessionId::from("sess-a"));
    for (method, uri, body) in &routes {
        let (status, _) = board(&state, &token, method, uri, body.clone()).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {uri} revoked");
    }
}

#[tokio::test]
async fn a_token_of_a_session_that_no_longer_exists_is_refused() {
    let state = test_state().await;
    let token = state.board_tokens().mint(&SessionId::from("sess-gone"));
    let (status, _) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn a_token_reaches_only_its_own_sessions_working_directory() {
    let state = test_state().await;
    let cwd_a = tempfile::tempdir().unwrap();
    let cwd_b = tempfile::tempdir().unwrap();
    board_file_at(cwd_a.path(), "a.board.json", "b-a", "Board A");
    board_file_at(cwd_b.path(), "b.board.json", "b-b", "Board B");
    let token_a = session_in(&state, "sess-a", cwd_a.path()).await;
    let token_b = session_in(&state, "sess-b", cwd_b.path()).await;

    let (status, listing) = board(&state, &token_a, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed_paths(&listing), ["a.board.json"]);
    let (_, listing) = board(&state, &token_b, "GET", "/board/boards", None).await;
    assert_eq!(listed_paths(&listing), ["b.board.json"]);

    let (status, own) = board(
        &state,
        &token_a,
        "GET",
        "/board/board?path=a.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(own["board"]["title"], "Board A");
    let (status, _) = board(
        &state,
        &token_a,
        "GET",
        "/board/board?path=b.board.json",
        None,
    )
    .await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "B's board is not in A's directory"
    );
    let (status, own) = board(
        &state,
        &token_b,
        "GET",
        "/board/board?path=b.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(own["board"]["title"], "Board B");
}
