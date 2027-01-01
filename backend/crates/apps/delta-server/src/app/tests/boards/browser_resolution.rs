//! Resolving and reopening a board's discussions: the person's alone,
//! through the browser's
//! `/api/sessions/{id}/board/discussions/{discussion_id}/resolve` and
//! `…/reopen`; shared by every session of the board; reopened by the agent's
//! reply; and left out of the agent's listing and its count of discussions
//! awaiting a reply.

use delta_usecase::{DiscussionStore, SessionEvent};

use super::comments::{listed_ids, Commented};
use super::*;

impl Commented {
    /// [`send`] with the per-run bearer token, as the browser sends it, for
    /// the session `session`.
    async fn browser_for(
        &self,
        session: &str,
        method: &str,
        route: &str,
        body: Option<serde_json::Value>,
    ) -> (StatusCode, serde_json::Value) {
        let uri = format!("/api/sessions/{session}/board/{route}?path=a.board.json");
        send(&self.state, Some(&bearer()), method, &uri, body).await
    }

    /// Resolve (`resolve`) or reopen (`reopen`) `discussion` from the browser
    /// of `sess-a`.
    async fn set(&self, discussion: &str, action: &str) -> (StatusCode, serde_json::Value) {
        self.browser_for(
            "sess-a",
            "POST",
            &format!("discussions/{discussion}/{action}"),
            None,
        )
        .await
    }

    /// Whether the discussion `discussion` is resolved, as the browser of
    /// `session` lists it and reads it, which must agree.
    async fn resolved_for(&self, session: &str, discussion: &str) -> bool {
        let (status, listing) = self.browser_for(session, "GET", "discussions", None).await;
        assert_eq!(status, StatusCode::OK, "{listing}");
        let entry = listing["discussions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["id"] == discussion)
            .unwrap_or_else(|| panic!("{discussion} is listed: {listing}"))
            .clone();
        let (status, read) = self
            .browser_for(session, "GET", &format!("discussions/{discussion}"), None)
            .await;
        assert_eq!(status, StatusCode::OK, "{read}");
        assert_eq!(entry["resolved"], read["resolved"], "{entry} {read}");
        entry["resolved"].as_bool().unwrap()
    }

    /// Whether the store holds `discussion` resolved.
    async fn stored_resolved(&self, discussion: &str) -> bool {
        self.state
            .interactor()
            .store()
            .discussion(&"b-a".into(), &discussion.into())
            .await
            .unwrap()
            .expect("the discussion is kept")
            .resolved
    }

    /// A person's comment on `discussion`, through the browser's endpoint,
    /// answered as it is.
    async fn person_writes(&self, discussion: &str, text: &str) -> (StatusCode, serde_json::Value) {
        self.browser_for(
            "sess-a",
            "POST",
            &format!("discussions/{discussion}/comments"),
            Some(serde_json::json!({ "body": text })),
        )
        .await
    }
}

/// The ids the agent's listing of `a.board.json` names, with `query` added.
async fn agent_listing(board: &Commented, query: &str) -> Vec<String> {
    let uri = format!("/board/board/discussions?path=a.board.json{query}");
    let (status, listing) = board.request("GET", &uri, None).await;
    assert_eq!(status, StatusCode::OK, "{listing}");
    listed_ids(&listing)
        .into_iter()
        .map(str::to_owned)
        .collect()
}

#[tokio::test]
async fn the_browser_resolves_and_reopens_a_discussion_and_every_session_of_the_board_sees_it() {
    let board = Commented::new().await;
    session_in(&board.state, "sess-b", board.cwd()).await;
    let (_, started) = board.start("node", "api", "Is this the entry?").await;
    let id = started["id"].as_str().unwrap().to_owned();
    assert_eq!(started["resolved"], false);
    board.person_replies(&id, "Yes.").await;
    assert!(!board.resolved_for("sess-a", &id).await);

    let (status, resolved) = board.set(&id, "resolve").await;
    assert_eq!(status, StatusCode::OK, "{resolved}");
    assert_eq!(resolved["id"], id.as_str());
    assert_eq!(resolved["resolved"], true);
    assert_eq!(
        resolved["awaiting_reply"], false,
        "a resolved discussion awaits no reply"
    );
    assert_eq!(resolved["comments"].as_array().unwrap().len(), 2);
    assert!(board.resolved_for("sess-a", &id).await);
    assert!(
        board.resolved_for("sess-b", &id).await,
        "another session of the board sees it resolved"
    );

    // Resolving again changes nothing.
    let (status, again) = board.set(&id, "resolve").await;
    assert_eq!(status, StatusCode::OK, "{again}");
    assert_eq!(again["resolved"], true);

    let (status, reopened) = board.set(&id, "reopen").await;
    assert_eq!(status, StatusCode::OK, "{reopened}");
    assert_eq!(reopened["resolved"], false);
    assert_eq!(reopened["awaiting_reply"], true);
    assert!(!board.resolved_for("sess-a", &id).await);
    assert!(!board.resolved_for("sess-b", &id).await);

    let (status, body) = board.set("t-missing", "resolve").await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    assert_eq!(body["code"], "discussion_not_found");
}

#[tokio::test]
async fn resolving_and_reopening_send_board_comments_changed() {
    let board = Commented::new().await;
    let (_, started) = board.start("node", "api", "Why?").await;
    let id = started["id"].as_str().unwrap().to_owned();
    let mut events = board.state.subscribe();
    let expected = SessionEvent::BoardCommentsChanged {
        session_id: SessionId::from("sess-a"),
        path: "a.board.json".to_owned(),
        discussion_id: id.as_str().into(),
    };
    for action in ["resolve", "reopen"] {
        let (status, body) = board.set(&id, action).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let sent: Vec<SessionEvent> = std::iter::from_fn(|| events.try_recv().ok())
            .filter(|event| matches!(event, SessionEvent::BoardCommentsChanged { .. }))
            .collect();
        assert_eq!(sent, std::slice::from_ref(&expected), "{action}");
    }
}

#[tokio::test]
async fn the_agents_board_api_cannot_resolve_or_reopen_a_discussion() {
    let board = Commented::new().await;
    let (_, started) = board.start("node", "api", "Why?").await;
    let id = started["id"].as_str().unwrap().to_owned();

    // No route under `/board/` resolves or reopens.
    for action in ["resolve", "reopen"] {
        let uri = format!("/board/board/discussions/{id}/{action}?path=a.board.json");
        let (status, body) = board.request("POST", &uri, None).await;
        assert!(status.is_client_error(), "{action}: {status} {body}");
    }
    assert!(!board.stored_resolved(&id).await);

    // The board token opens none of the browser's routes.
    board.set(&id, "resolve").await;
    assert!(board.stored_resolved(&id).await);
    let uri = format!("/api/sessions/sess-a/board/discussions/{id}/reopen?path=a.board.json");
    let (status, _) = board.request("POST", &uri, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert!(board.stored_resolved(&id).await);
}

#[tokio::test]
async fn the_agents_reply_reopens_a_resolved_discussion_and_the_persons_is_refused() {
    let board = Commented::new().await;
    let (_, started) = board.start("node", "api", "Is this the entry?").await;
    let id = started["id"].as_str().unwrap().to_owned();
    board.person_replies(&id, "Yes.").await;
    board.set(&id, "resolve").await;

    let (status, body) = board.person_writes(&id, "One more thing.").await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["code"], "discussion_resolved");
    let stored = board
        .state
        .interactor()
        .store()
        .discussion(&"b-a".into(), &id.as_str().into())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(stored.comments.len(), 2, "nothing was written");
    assert!(stored.resolved);

    let (status, replied) = board.reply(&id, "Then it stays.").await;
    assert_eq!(status, StatusCode::OK, "{replied}");
    assert_eq!(replied["resolved"], false);
    assert!(!board.resolved_for("sess-a", &id).await);

    // Reopened, the person replies again.
    let (status, body) = board.person_writes(&id, "Thanks.").await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[tokio::test]
async fn the_agents_listing_and_count_leave_out_resolved_discussions_unless_asked() {
    let board = Commented::new().await;
    let (_, kept) = board.start("node", "api", "Kept?").await;
    let (_, done) = board.start("node", "q", "Done?").await;
    let kept = kept["id"].as_str().unwrap().to_owned();
    let done = done["id"].as_str().unwrap().to_owned();
    board.person_replies(&kept, "Yes.").await;
    board.person_replies(&done, "Yes.").await;
    board.set(&done, "resolve").await;

    assert_eq!(agent_listing(&board, "").await, vec![kept.clone()]);
    let (status, all) = board
        .request(
            "GET",
            "/board/board/discussions?path=a.board.json&all=true",
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{all}");
    assert_eq!(listed_ids(&all), vec![kept.as_str(), done.as_str()]);
    assert_eq!(all["discussions"][0]["resolved"], false);
    assert_eq!(all["discussions"][1]["resolved"], true);
    assert_eq!(all["discussions"][1]["awaiting_reply"], false);

    let (status, shown) = board
        .request("GET", "/board/board?path=a.board.json", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{shown}");
    assert_eq!(
        shown["awaiting_replies"], 1,
        "the resolved discussion is not counted"
    );

    // The browser lists every discussion, saying which are resolved.
    let (status, listing) = board
        .browser_for("sess-a", "GET", "discussions", None)
        .await;
    assert_eq!(status, StatusCode::OK, "{listing}");
    assert_eq!(listed_ids(&listing).len(), 2);
}
