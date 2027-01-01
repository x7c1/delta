//! A person's comment on a board, written through the browser, tells the
//! session's agent with a send through the ordinary send queue: it resumes a
//! closed session, waits while the agent is in a turn, and is not added a
//! second time while one is still waiting. The agent's own comments tell
//! nobody.

use std::io::Write;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use axum::Router;
use serde_json::{json, Value};

use delta_usecase::SessionId;

use crate::support::{build_app, get, post_json, post_json_with_token, TICK_BOUND};

const SESSION: &str = "sess-board";
const BOARD: &str = "docs/orders.board.json";

/// The session's open sends, oldest first.
async fn open_sends(app: &Router) -> Vec<Value> {
    let (status, body) = get(app, &format!("/api/sessions/{SESSION}/sends")).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["sends"].as_array().expect("sends array").clone()
}

/// The person's comment `body` through the browser: on a new discussion on node
/// `api` when `discussion` is `None`, else as a reply to `discussion`. Answers
/// the discussion's id and the answer's `agent_notice`.
async fn person_comments(app: &Router, discussion: Option<&str>, body: &str) -> (String, Value) {
    let (uri, request) = match discussion {
        None => (
            format!("/api/sessions/{SESSION}/board/discussions?path={BOARD}"),
            json!({ "target": { "kind": "node", "id": "api" }, "body": body }),
        ),
        Some(discussion) => (
            format!("/api/sessions/{SESSION}/board/discussions/{discussion}/comments?path={BOARD}"),
            json!({ "body": body }),
        ),
    };
    let (status, answer) = post_json(app, &uri, request).await;
    assert_eq!(status, StatusCode::OK, "{answer}");
    (
        answer["id"].as_str().unwrap().to_owned(),
        answer["agent_notice"].clone(),
    )
}

#[tokio::test]
async fn a_persons_comment_tells_the_agent_once_per_waiting_notice() {
    let (app, tmux, transcript_path, state) = build_app();
    let transcript = transcript_path.to_str().unwrap().to_owned();
    let cwd = tempfile::tempdir().unwrap();
    let cwd_str = cwd.path().to_str().unwrap().to_owned();

    // A hook-registered session — closed, with no pane — that is idle.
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

    // The agent draws a board and comments on it: nobody is told.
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
    let (status, by_agent) = post_json_with_token(
        &app,
        &token,
        &format!("/board/board/discussions?path={BOARD}"),
        json!({ "target": { "kind": "node", "id": "api" }, "body": "Is this the entry?" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{by_agent}");
    assert!(by_agent.get("agent_notice").is_none(), "{by_agent}");
    let agent_discussion = by_agent["id"].as_str().unwrap().to_owned();
    assert!(
        open_sends(&app).await.is_empty(),
        "the agent's comment sends nothing"
    );
    assert_eq!(tmux.created.load(Ordering::SeqCst), 0);

    // The person starts a discussion: the closed session is resumed to take one
    // notice naming the board, on its main thread.
    let (discussion, notice) = person_comments(&app, None, "Which queue?").await;
    assert_eq!(notice, json!({ "status": "sent" }));
    assert_eq!(tmux.created.load(Ordering::SeqCst), 1, "resumed");
    let sends = open_sends(&app).await;
    assert_eq!(sends.len(), 1, "{sends:?}");
    let text = sends[0]["text"].as_str().unwrap().to_owned();
    assert_eq!(
        text,
        format!(
            "<delta-board-notice>New comments on the board {BOARD}. Read them with \
             `delta-board comments {BOARD}` and reply in their discussions, not in this \
             conversation.</delta-board-notice>"
        )
    );
    let (_, sessions) = get(&app, "/api/sessions").await;
    assert_eq!(
        sends[0]["thread_id"], sessions["sessions"][0]["main_thread_id"],
        "sent to the session's main thread"
    );

    // A reply while the resume still holds that notice, untyped, adds none.
    let (_, notice) = person_comments(&app, Some(&discussion), "Or the other one?").await;
    assert_eq!(notice, json!({ "status": "already_waiting" }));
    assert_eq!(open_sends(&app).await.len(), 1);

    // The resumed agent is ready, and the notice is typed and echoed: the
    // agent's turn on it begins.
    let (status, _) = post_json(
        &app,
        "/hooks/session-start",
        json!({ "session_id": SESSION, "source": "resume",
                "transcript_path": transcript, "cwd": cwd_str }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    state
        .interactor()
        .dispatch_ready_resumes(Instant::now() + Duration::from_secs(1), TICK_BOUND)
        .await;
    assert_eq!(tmux.sent.load(Ordering::SeqCst), 1, "the notice was typed");
    let line = json!({
        "uuid": "uuid-of-the-notice", "parentUuid": Value::Null, "type": "user",
        "promptId": "prompt-1", "timestamp": "2026-01-01T00:00:00Z",
        "message": { "role": "user", "content": text },
    });
    let mut file = std::fs::OpenOptions::new()
        .append(true)
        .open(&transcript_path)
        .unwrap();
    writeln!(file, "{line}").unwrap();
    let (status, _) = post_json(
        &app,
        "/hooks/user-prompt-submit",
        json!({ "prompt": text, "session_id": SESSION,
                "transcript_path": transcript, "cwd": cwd_str }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        open_sends(&app).await.is_empty(),
        "the notice was delivered"
    );

    // A comment after the notice was typed adds a new one, which waits for
    // the turn; another while it waits adds none, on any discussion.
    let (_, notice) = person_comments(&app, Some(&discussion), "One more thing.").await;
    assert_eq!(notice, json!({ "status": "sent" }));
    let (_, notice) = person_comments(&app, Some(&agent_discussion), "Yes, it is.").await;
    assert_eq!(notice, json!({ "status": "already_waiting" }));
    let sends = open_sends(&app).await;
    assert_eq!(sends.len(), 1, "{sends:?}");
    assert_eq!(sends[0]["status"], "queued");
    assert_eq!(sends[0]["text"], text.as_str());

    // The agent's reply adds nothing.
    let (status, _) = post_json_with_token(
        &app,
        &token,
        &format!("/board/board/discussions/{discussion}/comments?path={BOARD}"),
        json!({ "body": "The orders queue." }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(open_sends(&app).await.len(), 1);
    assert_eq!(tmux.sent.load(Ordering::SeqCst), 1);
}
