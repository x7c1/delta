use delta_model::SessionId;

use super::listed_ids;
use crate::interactor::testing::*;

/// The open head of the session list is in creation order, newest first,
/// whatever the sessions' activity: a conversation advancing in an older open
/// session does not lift it above a newer one. Closing a session moves it into
/// the closed stream at its activity position, and resuming it returns it to
/// its creation-time place among the open sessions, not to the top.
#[tokio::test]
async fn list_sessions_page_keeps_open_sessions_in_creation_order() {
    let ix = interactor();

    for (id, path, created_at) in [
        ("sess-first", "/tmp/first.jsonl", "2026-01-01T00:00:00Z"),
        ("sess-second", "/tmp/second.jsonl", "2026-01-02T00:00:00Z"),
        ("sess-third", "/tmp/third.jsonl", "2026-01-03T00:00:00Z"),
        ("sess-closed", "/tmp/closed.jsonl", "2026-01-04T00:00:00Z"),
    ] {
        ix.on_user_prompt_submit(submit_for(id, path, "seed"))
            .await
            .unwrap();
        ix.store()
            .set_session_created_at(&SessionId::from(id), created_at);
        ix.bind_open_session(&format!("delta-{id}"), &SessionId::from(id))
            .await;
    }

    // Activity lands in the reverse of creation order, so on recency alone
    // the oldest session would lead.
    for (path, uuid, at) in [
        ("/tmp/third.jsonl", "a-third", "2026-02-01T00:00:00Z"),
        ("/tmp/second.jsonl", "a-second", "2026-02-02T00:00:00Z"),
        ("/tmp/closed.jsonl", "a-closed", "2026-02-03T00:00:00Z"),
        ("/tmp/first.jsonl", "a-first", "2026-02-04T00:00:00Z"),
    ] {
        ix.transcript_fake()
            .push_to(path, assistant_line_at(uuid, "reply", at));
    }
    ix.poll_transcript(TICK_BOUND).await;
    ix.close_session(&SessionId::from("sess-closed"))
        .await
        .unwrap();

    let page = ix.list_sessions_page(None, 30).await.unwrap();
    assert_eq!(
        listed_ids(&page),
        vec!["sess-third", "sess-second", "sess-first", "sess-closed"],
        "open sessions are newest-created first, regardless of activity"
    );

    // Closing `sess-second` drops it into the closed stream by activity:
    // `sess-closed` (2026-02-03) is more recent than it (2026-02-02).
    ix.close_session(&SessionId::from("sess-second"))
        .await
        .unwrap();
    let page = ix.list_sessions_page(None, 30).await.unwrap();
    assert_eq!(
        listed_ids(&page),
        vec!["sess-third", "sess-first", "sess-closed", "sess-second"],
        "a closed session takes its activity position in the closed stream"
    );

    // Resuming it puts it back between the newer and the older open session,
    // where its creation time places it.
    ix.bind_open_session("delta-sess-second-again", &SessionId::from("sess-second"))
        .await;
    let page = ix.list_sessions_page(None, 30).await.unwrap();
    assert_eq!(
        listed_ids(&page),
        vec!["sess-third", "sess-second", "sess-first", "sess-closed"],
        "a resumed session returns to its creation-time position among the open ones"
    );
}
