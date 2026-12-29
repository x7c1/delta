//! The recorded history of a board: what a change through either endpoint
//! records, and what `GET /board/board/changes` and the count on
//! `GET /board/board` answer from it.

use super::*;

/// A batch of operations as a request body.
fn ops(ops: serde_json::Value) -> Option<serde_json::Value> {
    Some(serde_json::json!({ "ops": ops }))
}

/// Two sessions working in one directory holding `a.board.json` (`b-a`),
/// with their board tokens.
struct Shared {
    state: AppState,
    cwd: tempfile::TempDir,
    token_a: String,
    token_b: String,
}

impl Shared {
    async fn new() -> Shared {
        let state = test_state().await;
        let cwd = tempfile::tempdir().unwrap();
        let token_a = session_in(&state, "sess-a", cwd.path()).await;
        let token_b = session_in(&state, "sess-b", cwd.path()).await;
        board_file_at(cwd.path(), "a.board.json", "b-a", "A");
        Shared {
            state,
            cwd,
            token_a,
            token_b,
        }
    }

    /// A person's batch on `path`, through the browser's endpoint for
    /// `sess-a`.
    async fn person(&self, path: &str, batch: serde_json::Value) -> StatusCode {
        let uri = format!("/api/sessions/sess-a/board/ops?path={path}");
        send(&self.state, Some(&bearer()), "POST", &uri, ops(batch))
            .await
            .0
    }

    /// The agent's batch on `path`, with `sess-a`'s board token.
    async fn agent(&self, path: &str, batch: serde_json::Value) -> StatusCode {
        let uri = format!("/board/board/ops?path={path}");
        board(&self.state, &self.token_a, "POST", &uri, ops(batch))
            .await
            .0
    }

    /// `GET /board/board/changes` with `token`, and `query` after the path.
    async fn changes(&self, token: &str, path: &str, query: &str) -> serde_json::Value {
        let uri = format!("/board/board/changes?path={path}{query}");
        let (status, body) = board(&self.state, token, "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    /// The count of unread changes `GET /board/board` answers to `token`.
    async fn unread(&self, token: &str, path: &str) -> serde_json::Value {
        let uri = format!("/board/board?path={path}");
        let (status, body) = board(&self.state, token, "GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["unread_changes"].clone()
    }
}

/// The `kind` and author of each change in a changes response.
fn kinds(body: &serde_json::Value) -> Vec<(String, String)> {
    body["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|change| {
            (
                change["author"].as_str().unwrap().to_owned(),
                change["op"]["kind"].as_str().unwrap().to_owned(),
            )
        })
        .collect()
}

fn pair(author: &str, kind: &str) -> (String, String) {
    (author.to_owned(), kind.to_owned())
}

#[tokio::test]
async fn changes_through_either_endpoint_are_recorded_with_their_author() {
    let shared = Shared::new().await;
    let status = shared
        .person(
            "a.board.json",
            serde_json::json!([
                { "op": "add-node", "id": "api", "label": "API" },
                { "op": "add-node", "id": "q", "label": "Queue" },
            ]),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let status = shared
        .agent(
            "a.board.json",
            serde_json::json!([{ "op": "add-edge", "from": "api", "to": "q", "label": "enqueues" }]),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let status = shared
        .person(
            "a.board.json",
            serde_json::json!([{ "op": "set-node", "id": "api", "label": "API server" }]),
        )
        .await;
    assert_eq!(status, StatusCode::OK);

    let all = shared
        .changes(&shared.token_a, "a.board.json", "&all=true")
        .await;
    assert_eq!(
        kinds(&all),
        vec![
            pair("person", "node-added"),
            pair("person", "node-added"),
            pair("agent", "edge-added"),
            pair("person", "node-set"),
        ]
    );
    assert_eq!(all["truncated"], false);
    let ops: Vec<&serde_json::Value> = all["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|change| &change["op"])
        .collect();
    assert_eq!(ops[2]["edge"]["from"]["label"], "API");
    assert_eq!(ops[2]["edge"]["to"]["label"], "Queue");
    assert_eq!(ops[2]["edge"]["label"], "enqueues");
    assert_eq!(
        *ops[3],
        serde_json::json!({
            "kind": "node-set",
            "node": { "id": "api", "label": "API server" },
            "renamed_from": "API",
            "note": { "change": "kept" },
            "lane": { "change": "kept" },
            "group": { "change": "kept" },
        })
    );
}

#[tokio::test]
async fn a_refused_batch_and_a_create_record_nothing() {
    let shared = Shared::new().await;
    let (status, _) = board(
        &shared.state,
        &shared.token_a,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": "new.board.json", "title": "New" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let status = shared
        .person(
            "a.board.json",
            serde_json::json!([
                { "op": "add-node", "id": "x", "label": "X" },
                { "op": "remove-node", "id": "ghost" },
            ]),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

    for path in ["a.board.json", "new.board.json"] {
        let body = shared.changes(&shared.token_a, path, "&all=true").await;
        assert_eq!(body["changes"], serde_json::json!([]), "{path}");
    }
}

#[tokio::test]
async fn a_renamed_board_keeps_its_history() {
    let shared = Shared::new().await;
    shared
        .person(
            "a.board.json",
            serde_json::json!([{ "op": "add-node", "label": "API" }]),
        )
        .await;
    std::fs::rename(
        shared.cwd.path().join("a.board.json"),
        shared.cwd.path().join("renamed.board.json"),
    )
    .unwrap();

    assert_eq!(
        shared.unread(&shared.token_a, "renamed.board.json").await,
        1
    );
    let body = shared
        .changes(&shared.token_a, "renamed.board.json", "")
        .await;
    assert_eq!(kinds(&body), vec![pair("person", "node-added")]);
}

#[tokio::test]
async fn changes_answer_a_persons_operations_since_the_sessions_cursor() {
    let shared = Shared::new().await;
    shared
        .person(
            "a.board.json",
            serde_json::json!([
                { "op": "add-node", "id": "api", "label": "API" },
                { "op": "add-node", "id": "cache", "label": "Cache" },
            ]),
        )
        .await;
    shared
        .agent(
            "a.board.json",
            serde_json::json!([{ "op": "add-node", "id": "db", "label": "Database" }]),
        )
        .await;

    // Only the person's, oldest first.
    let first = shared.changes(&shared.token_a, "a.board.json", "").await;
    let labels: Vec<&str> = first["changes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|change| change["op"]["node"]["label"].as_str().unwrap())
        .collect();
    assert_eq!(labels, vec!["API", "Cache"]);
    // The cursor moved past everything, the agent's operation included.
    let again = shared.changes(&shared.token_a, "a.board.json", "").await;
    assert_eq!(again["changes"], serde_json::json!([]));
    assert_eq!(
        shared
            .changes(&shared.token_a, "a.board.json", "&all=true")
            .await["changes"],
        serde_json::json!([])
    );

    shared
        .agent(
            "a.board.json",
            serde_json::json!([{ "op": "add-edge", "from": "api", "to": "db" }]),
        )
        .await;
    shared
        .person(
            "a.board.json",
            serde_json::json!([{ "op": "remove-node", "id": "cache" }]),
        )
        .await;
    let all = shared
        .changes(&shared.token_a, "a.board.json", "&all=true")
        .await;
    assert_eq!(
        kinds(&all),
        vec![pair("agent", "edge-added"), pair("person", "node-removed")]
    );

    // The other session has read nothing yet: its cursor is its own.
    let other = shared.changes(&shared.token_b, "a.board.json", "").await;
    assert_eq!(
        kinds(&other),
        vec![
            pair("person", "node-added"),
            pair("person", "node-added"),
            pair("person", "node-removed"),
        ]
    );
}

#[tokio::test]
async fn a_first_read_answers_the_newest_hundred_and_flags_the_rest() {
    let shared = Shared::new().await;
    let batch: Vec<serde_json::Value> = (0..105)
        .map(|i| serde_json::json!({ "op": "add-node", "label": format!("N{i}") }))
        .collect();
    assert_eq!(
        shared
            .person("a.board.json", serde_json::Value::Array(batch))
            .await,
        StatusCode::OK
    );

    let body = shared.changes(&shared.token_a, "a.board.json", "").await;
    let changes = body["changes"].as_array().unwrap();
    assert_eq!(changes.len(), 100);
    assert_eq!(body["truncated"], true);
    assert_eq!(changes[0]["op"]["node"]["label"], "N5");
    assert_eq!(changes[99]["op"]["node"]["label"], "N104");
}

#[tokio::test]
async fn the_board_read_counts_unread_changes_without_moving_the_cursor() {
    let shared = Shared::new().await;
    assert_eq!(shared.unread(&shared.token_a, "a.board.json").await, 0);
    shared
        .person(
            "a.board.json",
            serde_json::json!([
                { "op": "add-node", "id": "api", "label": "API" },
                { "op": "set-node", "id": "api", "note": "public" },
            ]),
        )
        .await;
    shared
        .agent(
            "a.board.json",
            serde_json::json!([{ "op": "add-node", "label": "Mine" }]),
        )
        .await;

    assert_eq!(shared.unread(&shared.token_a, "a.board.json").await, 2);
    assert_eq!(shared.unread(&shared.token_a, "a.board.json").await, 2);
    assert_eq!(
        kinds(&shared.changes(&shared.token_a, "a.board.json", "").await).len(),
        2
    );
    assert_eq!(shared.unread(&shared.token_a, "a.board.json").await, 0);
    assert_eq!(shared.unread(&shared.token_b, "a.board.json").await, 2);

    // The browser's read carries no count.
    let (status, body) = send(
        &shared.state,
        Some(&bearer()),
        "GET",
        "/api/sessions/sess-a/board?path=a.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.get("unread_changes").is_none(), "{body}");
    assert!(body.get("awaiting_replies").is_none(), "{body}");
}

#[tokio::test]
async fn changes_of_a_missing_board_are_refused_as_its_read_is() {
    let shared = Shared::new().await;
    let (status, body) = board(
        &shared.state,
        &shared.token_a,
        "GET",
        "/board/board/changes?path=none.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["code"], "board_not_found");
    let (status, _) = send(
        &shared.state,
        Some(&bearer()),
        "GET",
        "/board/board/changes?path=a.board.json",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
