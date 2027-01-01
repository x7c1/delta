//! The discussions on a board's nodes, edges, lanes and groups, as the agent
//! lists, starts, reads and replies to them (`/board/board/discussions…`), and
//! the count of discussions awaiting a reply on `GET /board/board`.

use delta_model::{AgentProvider, MAX_COMMENT_BODY_CHARS};
use delta_usecase::{SessionRecordStore, SpawningSession};

use super::*;

/// A session working in a directory holding `a.board.json` (`b-a`) with the
/// nodes `api` and `q` and the edge `e-1` between them, with its board token.
pub(super) struct Commented {
    pub(super) state: AppState,
    cwd: tempfile::TempDir,
    token: String,
}

impl Commented {
    pub(super) async fn new() -> Commented {
        let state = test_state().await;
        let cwd = tempfile::tempdir().unwrap();
        let token = session_in(&state, "sess-a", cwd.path()).await;
        Commented::drawn(state, cwd, token).await
    }

    /// [`Self::new`], with `sess-a` a Codex session rather than a Claude one.
    pub(super) async fn codex() -> Commented {
        let state = test_state().await;
        let cwd = tempfile::tempdir().unwrap();
        let id = SessionId::from("sess-a");
        state
            .interactor()
            .store()
            .insert_spawning_session(SpawningSession {
                id: &id,
                cwd: &cwd.path().to_string_lossy(),
                branch_at_launch: None,
                repo_root: None,
                requested_workdir: None,
                repository_display_name: None,
                provider: AgentProvider::Codex,
                pull_request_number: None,
            })
            .await
            .unwrap();
        let token = state.board_tokens().mint(&id);
        Commented::drawn(state, cwd, token).await
    }

    /// The session working in `cwd`, with `a.board.json` drawn there.
    async fn drawn(state: AppState, cwd: tempfile::TempDir, token: String) -> Commented {
        board_file_at(cwd.path(), "a.board.json", "b-a", "A");
        let commented = Commented { state, cwd, token };
        let (status, body) = commented
            .request(
                "POST",
                "/board/board/ops?path=a.board.json",
                Some(serde_json::json!({ "ops": [
                    { "op": "add-node", "id": "api", "label": "API" },
                    { "op": "add-node", "id": "q", "label": "Queue" },
                    { "op": "add-edge", "id": "e-1", "from": "api", "to": "q", "label": "enqueues" },
                ] })),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        commented
    }

    /// The session's working directory, which holds `a.board.json`.
    pub(super) fn cwd(&self) -> &Path {
        self.cwd.path()
    }

    pub(super) async fn request(
        &self,
        method: &str,
        uri: &str,
        body: Option<serde_json::Value>,
    ) -> (StatusCode, serde_json::Value) {
        board(&self.state, &self.token, method, uri, body).await
    }

    /// Start a discussion on `kind` `id` with `text`, as the agent.
    pub(super) async fn start(
        &self,
        kind: &str,
        id: &str,
        text: &str,
    ) -> (StatusCode, serde_json::Value) {
        self.request(
            "POST",
            "/board/board/discussions?path=a.board.json",
            Some(serde_json::json!({ "target": { "kind": kind, "id": id }, "body": text })),
        )
        .await
    }

    pub(super) async fn reply(
        &self,
        discussion: &str,
        text: &str,
    ) -> (StatusCode, serde_json::Value) {
        let uri = format!("/board/board/discussions/{discussion}/comments?path=a.board.json");
        self.request("POST", &uri, Some(serde_json::json!({ "body": text })))
            .await
    }

    async fn list(&self) -> serde_json::Value {
        let (status, body) = self
            .request("GET", "/board/board/discussions?path=a.board.json", None)
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    /// A person's comment `text` added to `discussion`, through the browser's
    /// endpoint.
    pub(super) async fn person_replies(&self, discussion: &str, text: &str) {
        let uri = format!(
            "/api/sessions/sess-a/board/discussions/{discussion}/comments?path=a.board.json"
        );
        let (status, body) = send(
            &self.state,
            Some(&bearer()),
            "POST",
            &uri,
            Some(serde_json::json!({ "body": text })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
}

pub(super) fn listed_ids(listing: &serde_json::Value) -> Vec<&str> {
    listing["discussions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|discussion| discussion["id"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn the_agent_starts_reads_and_replies_to_a_discussion() {
    let board = Commented::new().await;
    let (status, started) = board.start("node", "api", "Is this\nthe only entry?").await;
    assert_eq!(status, StatusCode::OK, "{started}");
    let id = started["id"].as_str().unwrap().to_owned();
    assert!(id.starts_with("t-"), "{id}");
    assert_eq!(
        started["target"],
        serde_json::json!({ "kind": "node", "node": { "id": "api", "label": "API" } })
    );
    assert_eq!(started["awaiting_reply"], false);
    assert_eq!(started["comments"][0]["author"], "agent");
    assert_eq!(started["comments"][0]["body"], "Is this\nthe only entry?");

    let (status, replied) = board.reply(&id, "Yes, for now.").await;
    assert_eq!(status, StatusCode::OK, "{replied}");
    assert_eq!(replied["comments"].as_array().unwrap().len(), 2);

    // From the agent's last comment on, or all of it when asked.
    let whole = vec!["Is this\nthe only entry?", "Yes, for now."];
    for (query, bodies, earlier) in [
        ("", whole[1..].to_vec(), serde_json::json!(1)),
        ("&all=true", whole.clone(), serde_json::Value::Null),
    ] {
        let uri = format!("/board/board/discussions/{id}?path=a.board.json{query}");
        let (status, read) = board.request("GET", &uri, None).await;
        assert_eq!(status, StatusCode::OK, "{read}");
        let read_bodies: Vec<&str> = read["comments"]
            .as_array()
            .unwrap()
            .iter()
            .map(|comment| comment["body"].as_str().unwrap())
            .collect();
        assert_eq!(read_bodies, bodies);
        assert_eq!(read["earlier_comments"], earlier);
    }

    let (status, on_edge) = board.start("edge", "e-1", "Sync or async?").await;
    assert_eq!(status, StatusCode::OK, "{on_edge}");
    assert_eq!(on_edge["target"]["edge"]["from"]["label"], "API");
    assert_eq!(on_edge["target"]["edge"]["to"]["label"], "Queue");
    assert_eq!(on_edge["target"]["edge"]["label"], "enqueues");

    let listing = board.list().await;
    assert_eq!(listing["discussions"].as_array().unwrap().len(), 2);
    let first = &listing["discussions"][1];
    assert_eq!(first["id"], id.as_str());
    assert_eq!(first["comments"], 2);
    assert_eq!(first["last_author"], "agent");
    assert_eq!(first["awaiting_reply"], false);
}

#[tokio::test]
async fn a_discussion_awaiting_a_reply_is_flagged_listed_first_and_counted() {
    let board = Commented::new().await;
    let (_, older) = board.start("node", "api", "first").await;
    let (_, newer) = board.start("node", "q", "second").await;
    let older = older["id"].as_str().unwrap();
    let newer = newer["id"].as_str().unwrap();
    assert_eq!(listed_ids(&board.list().await), vec![newer, older]);

    board.person_replies(older, "a person answers").await;
    let listing = board.list().await;
    assert_eq!(listed_ids(&listing), vec![older, newer]);
    assert_eq!(listing["discussions"][0]["awaiting_reply"], true);
    assert_eq!(listing["discussions"][0]["last_author"], "person");

    let (status, shown) = board
        .request("GET", "/board/board?path=a.board.json", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{shown}");
    assert_eq!(shown["awaiting_replies"], 1);

    let (status, read) = board
        .request(
            "GET",
            &format!("/board/board/discussions/{older}?path=a.board.json"),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{read}");
    assert_eq!(read["awaiting_reply"], true);
}

#[tokio::test]
async fn a_discussion_whose_target_left_the_board_is_left_out() {
    let board = Commented::new().await;
    let (_, gone) = board.start("edge", "e-1", "on the edge").await;
    let (_, kept) = board.start("node", "api", "on the node").await;
    let gone = gone["id"].as_str().unwrap();
    let kept = kept["id"].as_str().unwrap();
    board.person_replies(gone, "awaiting").await;

    let (status, body) = board
        .request(
            "POST",
            "/board/board/ops?path=a.board.json",
            Some(serde_json::json!({ "ops": [{ "op": "remove-node", "id": "q" }] })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    assert_eq!(listed_ids(&board.list().await), vec![kept]);
    let (_, shown) = board
        .request("GET", "/board/board?path=a.board.json", None)
        .await;
    assert_eq!(shown["awaiting_replies"], 0);
    let (status, body) = board
        .request(
            "GET",
            &format!("/board/board/discussions/{gone}?path=a.board.json"),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert_eq!(body["code"], "discussion_not_found");
    let (status, _) = board.reply(gone, "still there?").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_discussion_about_a_lane_or_a_group_goes_and_comes_back_with_it() {
    let board = Commented::new().await;
    let ops = |op: serde_json::Value| {
        let body = serde_json::json!({ "ops": [op] });
        let board = &board;
        async move {
            let (status, body) = board
                .request("POST", "/board/board/ops?path=a.board.json", Some(body))
                .await;
            assert_eq!(status, StatusCode::OK, "{body}");
        }
    };
    for kind in ["lane", "group"] {
        let add = serde_json::json!({
            "op": format!("add-{kind}"), "id": "backend", "label": "Backend",
        });
        ops(add.clone()).await;

        let (status, started) = board.start(kind, "backend", "Who owns this?").await;
        assert_eq!(status, StatusCode::OK, "{started}");
        let target =
            serde_json::json!({ "kind": kind, kind: { "id": "backend", "label": "Backend" } });
        assert_eq!(started["target"], target);
        let id = started["id"].as_str().unwrap();
        board.person_replies(id, "The API team.").await;
        let listing = board.list().await;
        assert_eq!(listed_ids(&listing), vec![id]);
        assert_eq!(listing["discussions"][0]["target"], target);
        assert_eq!(listing["discussions"][0]["comments"], 2);

        // The browser starts one with the same target.
        let discussions = "/api/sessions/sess-a/board/discussions?path=a.board.json";
        let (status, by_person) = send(
            &board.state,
            Some(&bearer()),
            "POST",
            discussions,
            Some(serde_json::json!({
                "target": { "kind": kind, "id": "backend" }, "body": "And the budget?",
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{by_person}");
        assert_eq!(by_person["target"], target);

        let remove = serde_json::json!({ "op": format!("remove-{kind}"), "id": "backend" });
        ops(remove.clone()).await;
        assert!(listed_ids(&board.list().await).is_empty());
        let (status, body) = board.reply(id, "hello").await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
        ops(add).await;
        assert_eq!(listed_ids(&board.list().await).len(), 2);
        ops(remove).await;
    }
}

#[tokio::test]
async fn a_target_not_on_the_board_is_refused() {
    let board = Commented::new().await;
    for (kind, id, rule) in [
        ("node", "nope", "unknown_node"),
        ("edge", "api", "unknown_edge"),
        ("lane", "api", "unknown_lane"),
        ("group", "api", "unknown_group"),
    ] {
        let (status, body) = board.start(kind, id, "x").await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(body["code"], "comment_refused");
        assert_eq!(body["kind"], rule);
    }
    assert!(listed_ids(&board.list().await).is_empty());
}

#[tokio::test]
async fn an_empty_or_too_long_body_is_refused() {
    let board = Commented::new().await;
    let too_long = "a".repeat(MAX_COMMENT_BODY_CHARS + 1);
    for (text, rule) in [(" \n ", "empty_body"), (too_long.as_str(), "body_too_long")] {
        let (status, body) = board.start("node", "api", text).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(body["code"], "comment_refused");
        assert_eq!(body["kind"], rule);
        assert!(
            body["error"].as_str().unwrap().contains("4000"),
            "the error states the bound: {body}"
        );
    }
    let (_, started) = board.start("node", "api", "fine").await;
    let id = started["id"].as_str().unwrap();
    let (status, body) = board.reply(id, "").await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["kind"], "empty_body");
    let (status, body) = board.reply("t-missing", "hello").await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
}
