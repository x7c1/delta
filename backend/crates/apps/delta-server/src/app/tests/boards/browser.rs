//! The browser's reads of a session's boards:
//! `GET /api/sessions/{id}/boards` and `GET /api/sessions/{id}/board`.

use super::*;
use axum::http::HeaderMap;

/// Drive one `GET` through the router with `authorization` and, when given,
/// `If-None-Match`, reading back its status, its headers and its raw body.
async fn get(
    state: &AppState,
    authorization: &str,
    uri: &str,
    if_none_match: Option<&str>,
) -> (StatusCode, HeaderMap, Vec<u8>) {
    use tower::ServiceExt;

    let mut request = axum::http::Request::builder()
        .header("host", "127.0.0.1")
        .header("authorization", authorization)
        .method("GET")
        .uri(uri);
    if let Some(tag) = if_none_match {
        request = request.header("if-none-match", tag);
    }
    let response = router(state.clone())
        .oneshot(request.body(axum::body::Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, headers, bytes.to_vec())
}

fn json(bytes: &[u8]) -> serde_json::Value {
    serde_json::from_slice(bytes).unwrap()
}

#[tokio::test]
async fn the_browser_reads_a_sessions_boards_with_the_bearer_token() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    std::fs::create_dir(cwd.path().join("docs")).unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "docs/orders.board.json", "b-o", "Orders");

    let (status, _, body) = get(&state, &bearer(), "/api/sessions/sess-a/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    let listing = json(&body);
    assert_eq!(listed_paths(&listing), ["docs/orders.board.json"]);
    let (_, agents_listing) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(listing, agents_listing, "the same listing as the agent's");

    let uri = "/api/sessions/sess-a/board?path=docs/orders.board.json";
    let (status, _, body) = get(&state, &bearer(), uri, None).await;
    assert_eq!(status, StatusCode::OK);
    let read_back = json(&body);
    assert_eq!(read_back["board"]["id"], "b-o");
    assert_eq!(read_back["board"]["title"], "Orders");
    let (_, mut agents_read) = board(
        &state,
        &token,
        "GET",
        "/board/board?path=docs/orders.board.json",
        None,
    )
    .await;
    // The agent's read also counts a person's changes it has not read and
    // the discussions awaiting its reply.
    let agents_only = agents_read.as_object_mut().unwrap();
    for count in ["unread_changes", "awaiting_replies"] {
        assert_eq!(
            agents_only.remove(count),
            Some(serde_json::json!(0)),
            "{count}"
        );
    }
    assert_eq!(read_back, agents_read, "the same board as the agent's");

    // A board token opens neither: it is not the browser's credential.
    for uri in ["/api/sessions/sess-a/boards", uri] {
        let (status, _, _) = get(&state, &format!("Bearer {token}"), uri, None).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{uri}");
    }
}

#[tokio::test]
async fn an_unknown_session_is_404_and_a_path_that_breaks_a_rule_is_400() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    session_in(&state, "sess-a", cwd.path()).await;

    for uri in [
        "/api/sessions/sess-none/boards",
        "/api/sessions/sess-none/board?path=a.board.json",
    ] {
        let (status, _, body) = get(&state, &bearer(), uri, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        assert_eq!(json(&body)["code"], "session_not_found", "{uri}");
    }

    for (path, kind) in [
        ("..%2Fx.board.json", "dot_component"),
        ("%2Ftmp%2Fx.board.json", "absolute"),
        ("x.json", "not_board_file"),
    ] {
        let uri = format!("/api/sessions/sess-a/board?path={path}");
        let (status, _, body) = get(&state, &bearer(), &uri, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{path}");
        let body = json(&body);
        assert_eq!(body["code"], "board_path_invalid", "{path}");
        assert_eq!(body["kind"], kind, "{path}");
    }

    let (status, _, body) = get(
        &state,
        &bearer(),
        "/api/sessions/sess-a/board?path=none.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(json(&body)["code"], "board_not_found");
}

#[tokio::test]
async fn a_board_is_revalidated_by_its_revision() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    let uri = "/api/sessions/sess-a/board?path=a.board.json";

    let (status, headers, body) = get(&state, &bearer(), uri, None).await;
    assert_eq!(status, StatusCode::OK);
    let revision = json(&body)["revision"].as_str().unwrap().to_owned();
    assert_eq!(
        revision,
        revision_of(&read(cwd.path().join("a.board.json")))
    );
    let etag = headers["etag"].to_str().unwrap().to_owned();
    assert_eq!(etag, format!("\"{revision}\""), "the ETag is the revision");

    // Unchanged: 304 and no body.
    let (status, headers, body) = get(&state, &bearer(), uri, Some(&etag)).await;
    assert_eq!(status, StatusCode::NOT_MODIFIED);
    assert!(body.is_empty());
    assert_eq!(headers["etag"].to_str().unwrap(), etag);
    assert_eq!(headers["cache-control"], "no-store");

    // A stale revision reads the board.
    let (status, _, body) = get(&state, &bearer(), uri, Some("\"stale\"")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json(&body)["revision"], revision.as_str());

    // Changed on disk from outside Delta: the old revision reads the new one.
    board_file_at(cwd.path(), "a.board.json", "b-a", "Renamed");
    let (status, headers, body) = get(&state, &bearer(), uri, Some(&etag)).await;
    assert_eq!(status, StatusCode::OK);
    let changed = json(&body);
    assert_eq!(changed["board"]["title"], "Renamed");
    let new_revision = changed["revision"].as_str().unwrap();
    assert_ne!(new_revision, revision);
    assert_eq!(
        new_revision,
        revision_of(&read(cwd.path().join("a.board.json")))
    );
    assert_eq!(
        headers["etag"].to_str().unwrap(),
        format!("\"{new_revision}\"")
    );
}

#[tokio::test]
async fn a_board_listing_is_revalidated_by_its_version() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    let uri = "/api/sessions/sess-a/boards";

    let (status, headers, body) = get(&state, &bearer(), uri, None).await;
    assert_eq!(status, StatusCode::OK);
    let version = json(&body)["version"].as_str().unwrap().to_owned();
    assert!(!version.is_empty());
    let etag = headers["etag"].to_str().unwrap().to_owned();
    assert_eq!(etag, format!("\"{version}\""), "the ETag is the version");

    // Unchanged: 304 and no body.
    let (status, headers, body) = get(&state, &bearer(), uri, Some(&etag)).await;
    assert_eq!(status, StatusCode::NOT_MODIFIED);
    assert!(body.is_empty());
    assert_eq!(headers["etag"].to_str().unwrap(), etag);
    assert_eq!(headers["cache-control"], "no-store");

    // An old version reads the listing with the current one.
    let (status, _, body) = get(&state, &bearer(), uri, Some("\"old\"")).await;
    assert_eq!(status, StatusCode::OK);
    let listing = json(&body);
    assert_eq!(listing["version"], version.as_str());
    assert_eq!(listed_paths(&listing), ["a.board.json"]);

    // A board added, renamed or removed, each from outside Delta, changes the
    // version, and the version held before reads the new listing. Removing
    // the last board added gives the first listing again, and its version.
    board_file_at(cwd.path(), "b.board.json", "b-b", "B");
    let added = relisted(&state, uri, &version, &["a.board.json", "b.board.json"]).await;
    std::fs::rename(
        cwd.path().join("b.board.json"),
        cwd.path().join("c.board.json"),
    )
    .unwrap();
    let renamed = relisted(&state, uri, &added, &["a.board.json", "c.board.json"]).await;
    std::fs::remove_file(cwd.path().join("c.board.json")).unwrap();
    let removed = relisted(&state, uri, &renamed, &["a.board.json"]).await;
    assert_eq!(removed, version);
}

/// Revalidate the listing at `uri` holding the version `held`, which must no
/// longer be current: the listing comes back with `paths` and a new version,
/// also as the `ETag`, which is answered.
async fn relisted(state: &AppState, uri: &str, held: &str, paths: &[&str]) -> String {
    let (status, headers, body) = get(state, &bearer(), uri, Some(&format!("\"{held}\""))).await;
    assert_eq!(status, StatusCode::OK, "{paths:?}");
    let listing = json(&body);
    assert_eq!(listed_paths(&listing), paths);
    let version = listing["version"].as_str().unwrap().to_owned();
    assert_ne!(version, held, "{paths:?} changes the version");
    assert_eq!(headers["etag"].to_str().unwrap(), format!("\"{version}\""));
    version
}

/// How many board ids the store has a seen time for, taken by sweeping them
/// all: a period of `-1` days puts the cutoff a day ahead, so every recorded
/// id counts as unseen, and the sweep removes and counts each one. The store of a
/// test state keeps nothing else by a board id, so the count is only of the
/// ids recorded as seen since the last call.
async fn swept_seen_ids(state: &AppState) -> u64 {
    use delta_usecase::SeenBoardStore;
    state
        .interactor()
        .store()
        .forget_unseen_boards(-1)
        .await
        .unwrap()
}

#[tokio::test]
async fn listing_or_reading_a_board_records_its_id_as_seen() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    board_file_at(cwd.path(), "b.board.json", "b-b", "B");
    std::fs::write(cwd.path().join("broken.board.json"), "not json").unwrap();
    assert_eq!(swept_seen_ids(&state).await, 0);

    // A listing records the readable boards it lists; an unreadable one has
    // no id to record. A `304` answer records them too.
    let list = "/api/sessions/sess-a/boards";
    let (status, headers, _) = get(&state, &bearer(), list, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(swept_seen_ids(&state).await, 2, "the browser's listing");
    let etag = headers["etag"].to_str().unwrap().to_owned();
    let (status, _, _) = get(&state, &bearer(), list, Some(&etag)).await;
    assert_eq!(status, StatusCode::NOT_MODIFIED);
    assert_eq!(swept_seen_ids(&state).await, 2, "the browser's 304 listing");
    let (status, _) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(swept_seen_ids(&state).await, 2, "the agent's listing");

    // A read records the board read, a `304` answer included.
    let read = "/api/sessions/sess-a/board?path=a.board.json";
    let (status, headers, _) = get(&state, &bearer(), read, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(swept_seen_ids(&state).await, 1, "the browser's read");
    let etag = headers["etag"].to_str().unwrap().to_owned();
    let (status, _, _) = get(&state, &bearer(), read, Some(&etag)).await;
    assert_eq!(status, StatusCode::NOT_MODIFIED);
    assert_eq!(swept_seen_ids(&state).await, 1, "the browser's 304 read");
    let (status, _) = board(
        &state,
        &token,
        "GET",
        "/board/board?path=a.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(swept_seen_ids(&state).await, 1, "the agent's read");
}
