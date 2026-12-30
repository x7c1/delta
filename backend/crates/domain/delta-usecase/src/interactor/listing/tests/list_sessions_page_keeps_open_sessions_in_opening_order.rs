use delta_model::SessionId;

use super::listed_ids;
use crate::interactor::testing::*;

/// The open head of the session list is in the order its sessions were opened,
/// oldest first, whatever their creation time or activity: a conversation
/// advancing in an open session does not move it. Closing a session moves it
/// into the closed stream at its activity position, and resuming it lists it
/// below every open session — the place a just-started session takes — rather
/// than back at the place it was opened at first, which would shift the
/// sessions below it.
#[tokio::test]
async fn list_sessions_page_keeps_open_sessions_in_opening_order() {
    let ix = interactor();

    // Opened in this order, but created in the reverse one, so creation time
    // alone would list them the other way round.
    for (id, path, created_at) in [
        ("sess-first", "/tmp/first.jsonl", "2026-01-04T00:00:00Z"),
        ("sess-second", "/tmp/second.jsonl", "2026-01-03T00:00:00Z"),
        ("sess-third", "/tmp/third.jsonl", "2026-01-02T00:00:00Z"),
        ("sess-closed", "/tmp/closed.jsonl", "2026-01-01T00:00:00Z"),
    ] {
        ix.on_user_prompt_submit(submit_for(id, path, "seed"))
            .await
            .unwrap();
        ix.store()
            .set_session_created_at(&SessionId::from(id), created_at);
        ix.bind_open_session(&format!("delta-{id}"), &SessionId::from(id))
            .await;
    }

    // Activity lands in yet another order, so recency alone would list
    // `sess-first` first and `sess-third` last.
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
        vec!["sess-first", "sess-second", "sess-third", "sess-closed"],
        "open sessions are oldest-opened first, regardless of creation and activity"
    );

    // Closing `sess-second` drops it into the closed stream by activity:
    // `sess-closed` (2026-02-03) is more recent than it (2026-02-02).
    ix.close_session(&SessionId::from("sess-second"))
        .await
        .unwrap();
    let page = ix.list_sessions_page(None, 30).await.unwrap();
    assert_eq!(
        listed_ids(&page),
        vec!["sess-first", "sess-third", "sess-closed", "sess-second"],
        "a closed session takes its activity position in the closed stream"
    );

    // Resuming it lists it below every open session.
    ix.open_session(&SessionId::from("sess-second"))
        .await
        .unwrap();
    let page = ix.list_sessions_page(None, 30).await.unwrap();
    assert_eq!(
        listed_ids(&page),
        vec!["sess-first", "sess-third", "sess-second", "sess-closed"],
        "a resumed session is listed below every open session"
    );
}
