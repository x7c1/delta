//! The browser's reads and writes of a board's discussions
//! (`/api/sessions/{id}/board/discussions…`), what the person has read, and the
//! `board_comments_changed` event every comment and every mark-read sends.

use delta_model::CommentAuthor;
use delta_usecase::{DiscussionStore, SessionEvent};
use tokio::sync::broadcast::error::TryRecvError;
use tokio::sync::broadcast::Receiver;

use super::comments::{listed_ids, Commented};
use super::*;

impl Commented {
    /// [`send`] with the per-run bearer token, as the browser sends it.
    async fn browser(
        &self,
        method: &str,
        uri: &str,
        body: Option<serde_json::Value>,
    ) -> (StatusCode, serde_json::Value) {
        send(&self.state, Some(&bearer()), method, uri, body).await
    }

    async fn person_starts(&self, kind: &str, id: &str, text: &str) -> serde_json::Value {
        let (status, body) = self
            .browser(
                "POST",
                "/api/sessions/sess-a/board/discussions?path=a.board.json",
                Some(serde_json::json!({ "target": { "kind": kind, "id": id }, "body": text })),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    async fn mark_read(&self, discussion: &str) -> (StatusCode, serde_json::Value) {
        let uri =
            format!("/api/sessions/sess-a/board/discussions/{discussion}/read?path=a.board.json");
        self.browser("POST", &uri, None).await
    }

    async fn browser_list(&self) -> serde_json::Value {
        let (status, body) = self
            .browser(
                "GET",
                "/api/sessions/sess-a/board/discussions?path=a.board.json",
                None,
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    /// Whether the browser's listing says the person has `discussion` to read.
    async fn unread(&self, discussion: &str) -> bool {
        let listing = self.browser_list().await;
        let entry = listing["discussions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["id"] == discussion)
            .unwrap_or_else(|| panic!("{discussion} is listed: {listing}"));
        entry["unread"].as_bool().unwrap()
    }
}

/// The `board_comments_changed` events received so far, leaving none behind.
fn comment_events(events: &mut Receiver<SessionEvent>) -> Vec<SessionEvent> {
    let mut received = Vec::new();
    loop {
        match events.try_recv() {
            Ok(event @ SessionEvent::BoardCommentsChanged { .. }) => received.push(event),
            Ok(_) => {}
            Err(TryRecvError::Empty) => return received,
            Err(err) => panic!("the event stream failed: {err}"),
        }
    }
}

fn changed(discussion: &str) -> SessionEvent {
    SessionEvent::BoardCommentsChanged {
        session_id: SessionId::from("sess-a"),
        path: "a.board.json".to_owned(),
        discussion_id: discussion.into(),
    }
}

#[tokio::test]
async fn the_person_starts_reads_and_replies_to_a_discussion_in_the_browser() {
    let board = Commented::new().await;
    let started = board.person_starts("edge", "e-1", "Sync or async?").await;
    let id = started["id"].as_str().unwrap().to_owned();
    assert!(id.starts_with("t-"), "{id}");
    assert_eq!(started["target"]["edge"]["label"], "enqueues");
    assert_eq!(started["comments"][0]["author"], "person");
    assert_eq!(started["awaiting_reply"], true);

    let (status, _) = board.reply(&id, "Async.").await;
    assert_eq!(status, StatusCode::OK);
    board.person_replies(&id, "Thanks.").await;

    let (status, read) = board
        .browser(
            "GET",
            &format!("/api/sessions/sess-a/board/discussions/{id}?path=a.board.json"),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{read}");
    let comments: Vec<(&str, &str)> = read["comments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|comment| {
            (
                comment["author"].as_str().unwrap(),
                comment["body"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        comments,
        vec![
            ("person", "Sync or async?"),
            ("agent", "Async."),
            ("person", "Thanks.")
        ]
    );

    // Written by `person`, from the session the request named.
    let stored = board
        .state
        .interactor()
        .store()
        .discussion(&"b-a".into(), &id.as_str().into())
        .await
        .unwrap()
        .unwrap();
    for comment in &stored.comments {
        assert_eq!(comment.session_id, SessionId::from("sess-a"));
    }
    assert_eq!(stored.comments[2].author, CommentAuthor::Person);

    let listing = board.browser_list().await;
    assert_eq!(listed_ids(&listing), vec![id.as_str()]);
    let entry = &listing["discussions"][0];
    assert_eq!(entry["comments"], 3);
    assert_eq!(entry["last_author"], "person");
    assert_eq!(entry["awaiting_reply"], true);
    assert_eq!(entry["unread"], false);
    assert_eq!(
        entry["target"],
        serde_json::json!({ "kind": "edge", "edge": {
            "id": "e-1",
            "from": { "id": "api", "label": "API" },
            "to": { "id": "q", "label": "Queue" },
            "label": "enqueues",
        } })
    );
}

#[tokio::test]
async fn the_agents_comment_is_unread_until_the_person_marks_the_discussion_read() {
    let board = Commented::new().await;
    let (_, started) = board.start("node", "api", "Is this the only entry?").await;
    let id = started["id"].as_str().unwrap().to_owned();
    assert!(board.unread(&id).await);

    let (status, body) = board.mark_read(&id).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    assert!(!board.unread(&id).await);

    board.reply(&id, "And another thing.").await;
    assert!(board.unread(&id).await, "a newer agent's comment is unread");

    board.person_replies(&id, "Yes.").await;
    assert!(
        !board.unread(&id).await,
        "a comment the person writes leaves the discussion read"
    );
}

#[tokio::test]
async fn the_browser_is_refused_as_the_agent_is() {
    let board = Commented::new().await;
    let (status, body) = board
        .browser(
            "POST",
            "/api/sessions/sess-a/board/discussions?path=a.board.json",
            Some(serde_json::json!({ "target": { "kind": "node", "id": "nope" }, "body": "x" })),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(body["code"], "comment_refused");
    assert_eq!(body["kind"], "unknown_node");

    let (status, body) = board.mark_read("t-missing").await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert_eq!(body["code"], "discussion_not_found");

    let (status, body) = board
        .browser(
            "GET",
            "/api/sessions/sess-x/board/discussions?path=a.board.json",
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert_eq!(body["code"], "session_not_found");

    // The board token opens none of the browser's routes.
    let (status, _) = board
        .request(
            "GET",
            "/api/sessions/sess-a/board/discussions?path=a.board.json",
            None,
        )
        .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(listed_ids(&board.browser_list().await).is_empty());
}

#[tokio::test]
async fn every_comment_and_mark_read_sends_board_comments_changed() {
    let board = Commented::new().await;
    let mut events = board.state.subscribe();

    let (_, by_agent) = board.start("node", "api", "agent starts").await;
    let agent_discussion = by_agent["id"].as_str().unwrap().to_owned();
    assert_eq!(comment_events(&mut events), [changed(&agent_discussion)]);

    board.reply(&agent_discussion, "agent replies").await;
    assert_eq!(comment_events(&mut events), [changed(&agent_discussion)]);

    let by_person = board.person_starts("node", "q", "person starts").await;
    let person_discussion = by_person["id"].as_str().unwrap().to_owned();
    assert_eq!(comment_events(&mut events), [changed(&person_discussion)]);

    board
        .person_replies(&agent_discussion, "person replies")
        .await;
    assert_eq!(comment_events(&mut events), [changed(&agent_discussion)]);

    let (status, _) = board.mark_read(&agent_discussion).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(comment_events(&mut events), [changed(&agent_discussion)]);

    // Reads and refusals say nothing.
    board.browser_list().await;
    board.mark_read("t-missing").await;
    board.reply(&agent_discussion, "").await;
    assert_eq!(comment_events(&mut events), []);
}

#[tokio::test]
async fn a_comment_the_agent_cannot_be_told_of_is_kept_and_the_answer_says_why() {
    // The session's transcript does not exist, so it cannot be resumed to
    // take the notice.
    let board = Commented::new().await;
    let started = board.person_starts("node", "api", "Why here?").await;
    let id = started["id"].as_str().unwrap().to_owned();
    assert_eq!(started["agent_notice"]["status"], "not_sent", "{started}");
    let reason = started["agent_notice"]["reason"].as_str().unwrap();
    assert!(reason.contains("cannot be resumed"), "{reason}");

    let uri = format!("/api/sessions/sess-a/board/discussions/{id}/comments?path=a.board.json");
    let (status, replied) = board
        .browser("POST", &uri, Some(serde_json::json!({ "body": "Still?" })))
        .await;
    assert_eq!(status, StatusCode::OK, "{replied}");
    assert_eq!(replied["agent_notice"]["status"], "not_sent", "{replied}");

    // Both comments are kept.
    let (status, read) = board
        .browser(
            "GET",
            &format!("/api/sessions/sess-a/board/discussions/{id}?path=a.board.json"),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{read}");
    assert_eq!(read["comments"].as_array().unwrap().len(), 2);
    assert!(
        read.get("agent_notice").is_none(),
        "reading says nothing of it"
    );
    let sends = board
        .state
        .interactor()
        .open_sends_for(&SessionId::from("sess-a"))
        .await
        .unwrap();
    assert!(sends.is_empty(), "no send was written: {sends:?}");
}

/// The `agent_notice` of a comment on a Codex session: not sent, saying that
/// its agent cannot read board comments.
fn assert_codex_not_told(answer: &serde_json::Value) {
    assert_eq!(answer["agent_notice"]["status"], "not_sent", "{answer}");
    let reason = answer["agent_notice"]["reason"].as_str().unwrap();
    assert!(reason.contains("Codex"), "{reason}");
    assert!(reason.contains("cannot read board comments"), "{reason}");
}

#[tokio::test]
async fn a_codex_sessions_agent_is_not_told_of_a_new_discussion() {
    let board = Commented::codex().await;
    let started = board.person_starts("node", "api", "Why here?").await;
    assert_codex_not_told(&started);

    let id = started["id"].as_str().unwrap();
    let stored = board
        .state
        .interactor()
        .store()
        .discussion(&"b-a".into(), &id.into())
        .await
        .unwrap()
        .expect("the comment is kept");
    assert_eq!(stored.comments.len(), 1);
    let sends = board
        .state
        .interactor()
        .open_sends_for(&SessionId::from("sess-a"))
        .await
        .unwrap();
    assert!(sends.is_empty(), "no send was enqueued: {sends:?}");
}

#[tokio::test]
async fn a_codex_sessions_agent_is_not_told_of_a_reply() {
    let board = Commented::codex().await;
    let (status, started) = board.start("node", "api", "Is this the entry?").await;
    assert_eq!(status, StatusCode::OK, "{started}");
    let id = started["id"].as_str().unwrap().to_owned();

    let uri = format!("/api/sessions/sess-a/board/discussions/{id}/comments?path=a.board.json");
    let (status, replied) = board
        .browser("POST", &uri, Some(serde_json::json!({ "body": "Yes." })))
        .await;
    assert_eq!(status, StatusCode::OK, "{replied}");
    assert_codex_not_told(&replied);
    assert_eq!(
        replied["comments"].as_array().unwrap().len(),
        2,
        "{replied}"
    );
    let sends = board
        .state
        .interactor()
        .open_sends_for(&SessionId::from("sess-a"))
        .await
        .unwrap();
    assert!(sends.is_empty(), "no send was enqueued: {sends:?}");
}
