//! Which conversation thread the notice of a person's board comment lands
//! on: the one the browser names with `conversation_thread_id`, the session's
//! main thread when it names none, and no comment at all when it names a
//! thread the session does not have. The notice still waits once per session,
//! whichever thread a later comment was written from.

use axum::http::StatusCode;
use axum::Router;
use serde_json::{json, Value};

use delta_server::AppState;
use delta_usecase::{NewSession, SessionId, SessionRecordStore, ThreadId, ThreadStore};

use crate::support::{build_app, get, post_json, post_json_with_token};

const SESSION: &str = "sess-board";
const OTHER_SESSION: &str = "sess-other";
const BOARD: &str = "docs/orders.board.json";

/// The app with `SESSION` registered — closed and idle — working in a
/// directory that holds `BOARD` with the node `api`, and with a sub-thread
/// branched off its main thread.
struct Drawn {
    app: Router,
    state: AppState,
    token: String,
    _cwd: tempfile::TempDir,
    main: i64,
    sub: i64,
}

async fn drawn() -> Drawn {
    let (app, _tmux, transcript_path, state) = build_app();
    let transcript = transcript_path.to_str().unwrap().to_owned();
    let cwd = tempfile::tempdir().unwrap();
    let cwd_str = cwd.path().to_str().unwrap().to_owned();
    let (status, _) = post_json(
        &app,
        "/hooks/user-prompt-submit",
        json!({ "prompt": "hello", "session_id": SESSION,
                "transcript_path": transcript, "cwd": cwd_str }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _) = post_json(&app, "/hooks/stop", json!({ "session_id": SESSION })).await;
    assert_eq!(status, StatusCode::OK);

    let token = state.board_tokens().mint(&SessionId::from(SESSION));
    std::fs::create_dir_all(cwd.path().join("docs")).unwrap();
    let (status, body) = post_json_with_token(
        &app,
        &token,
        "/board/boards",
        json!({ "path": BOARD, "title": "Orders" }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let (status, body) = post_json_with_token(
        &app,
        &token,
        &format!("/board/board/ops?path={BOARD}"),
        json!({ "ops": [{ "op": "add-node", "id": "api", "label": "API" }] }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let session = SessionId::from(SESSION);
    let store = state.interactor().store();
    let main = store.main_thread_id(&session).await.unwrap();
    let sub = store
        .create_thread(&session, "aside", Some(main))
        .await
        .unwrap()
        .id;
    Drawn {
        app,
        state,
        token,
        _cwd: cwd,
        main: main.value(),
        sub: sub.value(),
    }
}

impl Drawn {
    /// The session's open sends, oldest first.
    async fn open_sends(&self) -> Vec<Value> {
        let (status, body) = get(&self.app, &format!("/api/sessions/{SESSION}/sends")).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["sends"].as_array().expect("sends array").clone()
    }

    /// The agent starts a discussion on `api`, which tells nobody: its id.
    async fn agent_starts(&self) -> String {
        let (status, body) = post_json_with_token(
            &self.app,
            &self.token,
            &format!("/board/board/discussions?path={BOARD}"),
            json!({ "target": { "kind": "node", "id": "api" }, "body": "Is this the entry?" }),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["id"].as_str().unwrap().to_owned()
    }

    /// The person starts a discussion on `api` with `extra` merged into the
    /// body.
    async fn person_starts(&self, extra: Value) -> (StatusCode, Value) {
        let mut request = json!({ "target": { "kind": "node", "id": "api" }, "body": "Which?" });
        merge(&mut request, extra);
        post_json(
            &self.app,
            &format!("/api/sessions/{SESSION}/board/discussions?path={BOARD}"),
            request,
        )
        .await
    }

    /// The person replies in `discussion` with `extra` merged into the body.
    async fn person_replies(&self, discussion: &str, extra: Value) -> (StatusCode, Value) {
        let mut request = json!({ "body": "And?" });
        merge(&mut request, extra);
        post_json(
            &self.app,
            &format!(
                "/api/sessions/{SESSION}/board/discussions/{discussion}/comments?path={BOARD}"
            ),
            request,
        )
        .await
    }

    /// The board's discussions as the browser lists them.
    async fn discussions(&self) -> Value {
        let (status, body) = get(
            &self.app,
            &format!("/api/sessions/{SESSION}/board/discussions?path={BOARD}"),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body["discussions"].clone()
    }

    /// A thread of `OTHER_SESSION`, registered here for the purpose.
    async fn other_sessions_thread(&self) -> i64 {
        let store = self.state.interactor().store();
        store
            .register_session(NewSession {
                id: OTHER_SESSION.into(),
                cwd: "/tmp".to_owned(),
                transcript_path: format!("/tmp/{OTHER_SESSION}.jsonl"),
                branch_at_launch: None,
                repo_root: None,
                repository_display_name: None,
            })
            .await
            .unwrap();
        let other = SessionId::from(OTHER_SESSION);
        let main = store.main_thread_id(&other).await.unwrap();
        store
            .create_thread(&other, "elsewhere", Some(main))
            .await
            .unwrap()
            .id
            .value()
    }
}

/// `extra`'s fields set on `request`.
fn merge(request: &mut Value, extra: Value) {
    let request = request.as_object_mut().unwrap();
    for (key, value) in extra.as_object().unwrap() {
        request.insert(key.clone(), value.clone());
    }
}

/// That `sends` is the one notice, on `thread`.
fn one_notice_on(sends: &[Value], thread: i64) {
    assert_eq!(sends.len(), 1, "{sends:?}");
    assert!(
        sends[0]["text"]
            .as_str()
            .unwrap()
            .starts_with("<delta-board-notice>"),
        "{sends:?}"
    );
    assert_eq!(sends[0]["thread_id"], thread, "{sends:?}");
}

#[tokio::test]
async fn a_new_discussion_from_a_sub_thread_is_announced_on_that_sub_thread() {
    let drawn = drawn().await;
    let (status, answer) = drawn
        .person_starts(json!({ "conversation_thread_id": drawn.sub }))
        .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["agent_notice"], json!({ "status": "sent" }));
    one_notice_on(&drawn.open_sends().await, drawn.sub);
}

#[tokio::test]
async fn a_reply_from_a_sub_thread_is_announced_on_that_sub_thread() {
    let drawn = drawn().await;
    let discussion = drawn.agent_starts().await;
    let (status, answer) = drawn
        .person_replies(&discussion, json!({ "conversation_thread_id": drawn.sub }))
        .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["agent_notice"], json!({ "status": "sent" }));
    one_notice_on(&drawn.open_sends().await, drawn.sub);
}

#[tokio::test]
async fn a_comment_naming_no_conversation_thread_is_announced_on_the_main_thread() {
    let drawn = drawn().await;
    let (status, answer) = drawn.person_starts(json!({})).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    one_notice_on(&drawn.open_sends().await, drawn.main);
}

#[tokio::test]
async fn a_comment_naming_a_thread_the_session_does_not_have_is_refused_unwritten() {
    let drawn = drawn().await;
    let agent_discussion = drawn.agent_starts().await;
    let before = drawn.discussions().await;
    let elsewhere = drawn.other_sessions_thread().await;
    let unknown = elsewhere + 1000;
    // Not a thread of any session.
    assert!(drawn
        .state
        .interactor()
        .store()
        .thread(ThreadId(unknown))
        .await
        .unwrap()
        .is_none());

    for thread in [elsewhere, unknown] {
        let named = json!({ "conversation_thread_id": thread });
        let (status, body) = drawn.person_starts(named.clone()).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(body["code"], "comment_refused", "{body}");
        assert_eq!(body["kind"], "conversation_thread_not_found", "{body}");

        let (status, body) = drawn.person_replies(&agent_discussion, named).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
        assert_eq!(body["code"], "comment_refused", "{body}");
        assert_eq!(body["kind"], "conversation_thread_not_found", "{body}");
    }

    assert_eq!(drawn.discussions().await, before, "no comment was written");
    assert!(drawn.open_sends().await.is_empty(), "nothing was sent");
}

#[tokio::test]
async fn a_comment_from_another_thread_while_the_notice_waits_adds_none() {
    let drawn = drawn().await;
    let (status, answer) = drawn
        .person_starts(json!({ "conversation_thread_id": drawn.sub }))
        .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    let discussion = answer["id"].as_str().unwrap().to_owned();

    // The resume still holds the first notice, untyped: a comment written
    // from the main thread adds none, and the notice stays on the sub-thread.
    let (status, answer) = drawn
        .person_replies(&discussion, json!({ "conversation_thread_id": drawn.main }))
        .await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(
        answer["agent_notice"],
        json!({ "status": "already_waiting" })
    );
    one_notice_on(&drawn.open_sends().await, drawn.sub);
}
