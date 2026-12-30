//! The session list: the recency-ordered, cursor-paged closed stream
//! (`list_sessions_page`) and the open head read by id in the order its
//! sessions were opened (`list_sessions_by_ids`).

use delta_model::{SessionId, SessionStatus};
use delta_usecase::{NewSession, SessionPageCursor};

use super::super::super::SqliteStore;
use super::super::{new_session_with, spawning_session};
use super::{session_active_at, stamp_message};

/// The session-list page query is index-backed: its plan must walk
/// `ix_session_recency` and must NOT fall back to a full sort (temp b-tree).
/// Guards against a regression that reintroduces the O(total sessions) scan
/// (e.g. a correlated recency subquery or an ORDER BY the index can't satisfy).
#[tokio::test]
async fn list_sessions_page_uses_the_recency_index() {
    let store = SqliteStore::open_in_memory().unwrap();
    let conn = store.conn.lock().await;
    let plan: Vec<String> = conn
        .prepare(
            "EXPLAIN QUERY PLAN \
             SELECT id, cwd, transcript_path, title, status, created_at, \
                    last_activity_at, COALESCE(last_activity_at, created_at) AS recency \
             FROM session \
             WHERE (1 = 1) \
             ORDER BY recency DESC, created_at DESC, id DESC \
             LIMIT 10",
        )
        .unwrap()
        .query_map([], |r| r.get::<_, String>(3))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    let plan_text = plan.join("\n");
    assert!(
        plan_text.contains("ix_session_recency"),
        "page query should walk ix_session_recency, plan was:\n{plan_text}"
    );
    assert!(
        !plan_text.contains("USE TEMP B-TREE FOR ORDER BY"),
        "page query should not sort the whole table, plan was:\n{plan_text}"
    );
}

fn page_ids(rows: &[(delta_model::Session, Option<String>)]) -> Vec<String> {
    rows.iter().map(|(s, _)| s.id.as_str().to_owned()).collect()
}

#[tokio::test]
async fn list_sessions_page_orders_by_recency_descending() {
    let store = SqliteStore::open_in_memory().unwrap();
    session_active_at(&store, "sess-mid", "2026-02-01T00:00:00Z").await;
    session_active_at(&store, "sess-new", "2026-03-01T00:00:00Z").await;
    session_active_at(&store, "sess-old", "2026-01-01T00:00:00Z").await;

    let page = store.list_sessions_page(None, 10).await.unwrap();
    assert_eq!(page_ids(&page), vec!["sess-new", "sess-mid", "sess-old"]);
    // Each row carries its inline last activity; no follow-up lookup needed.
    assert_eq!(page[0].1.as_deref(), Some("2026-03-01T00:00:00Z"));
}

#[tokio::test]
async fn list_sessions_page_advances_across_pages_without_gap_or_overlap() {
    let store = SqliteStore::open_in_memory().unwrap();
    session_active_at(&store, "sess-a", "2026-04-01T00:00:00Z").await;
    session_active_at(&store, "sess-b", "2026-03-01T00:00:00Z").await;
    session_active_at(&store, "sess-c", "2026-02-01T00:00:00Z").await;
    session_active_at(&store, "sess-d", "2026-01-01T00:00:00Z").await;

    // First page of two, then resume after its last row.
    let first = store.list_sessions_page(None, 2).await.unwrap();
    assert_eq!(page_ids(&first), vec!["sess-a", "sess-b"]);

    let (last_session, last_activity) = first.last().unwrap();
    let cursor = SessionPageCursor {
        recency: last_activity.clone().unwrap(),
        created_at: last_session.created_at.clone(),
        id: last_session.id.as_str().to_owned(),
    };
    let second = store.list_sessions_page(Some(cursor), 2).await.unwrap();
    assert_eq!(
        page_ids(&second),
        vec!["sess-c", "sess-d"],
        "the next page resumes strictly after the cursor with no gap or overlap"
    );
}

#[tokio::test]
async fn list_sessions_page_breaks_recency_ties_by_id_descending() {
    let store = SqliteStore::open_in_memory().unwrap();
    // Equal recency (and registration bursts tie `created_at` too, at second
    // resolution): the `id` tiebreaker must put the larger id first, because
    // Delta-minted ids are time-ordered UUID v7 — the newest session of a tie
    // still sorts first.
    let shared = "2026-01-01T00:00:00Z";
    session_active_at(&store, "sess-a", shared).await;
    session_active_at(&store, "sess-b", shared).await;

    let page = store.list_sessions_page(None, 10).await.unwrap();
    assert_eq!(page_ids(&page), vec!["sess-b", "sess-a"]);
}

#[tokio::test]
async fn list_sessions_page_falls_back_to_created_at_for_message_less_session() {
    let store = SqliteStore::open_in_memory().unwrap();
    // One active session whose activity is far in the past, plus a message-less
    // session. The message-less one falls back to its own (just-now) created_at,
    // which sorts above the old activity.
    session_active_at(&store, "sess-old", "2020-01-01T00:00:00Z").await;
    let (quiet, _) = store
        .register_session(new_session_with("sess-quiet"))
        .await
        .unwrap();

    let page = store.list_sessions_page(None, 10).await.unwrap();
    assert_eq!(
        page_ids(&page),
        vec!["sess-quiet", "sess-old"],
        "a message-less session sorts on its created_at fallback"
    );
    // The message-less row exposes a NULL last_activity_at (not the fallback).
    let quiet_row = page.iter().find(|(s, _)| s.id == quiet.id).unwrap();
    assert_eq!(quiet_row.1, None);
}

#[tokio::test]
async fn list_sessions_page_lists_message_less_spawning_sessions() {
    let store = SqliteStore::open_in_memory().unwrap();
    session_active_at(&store, "sess-live", "2026-01-01T00:00:00Z").await;
    let spawning = SessionId::from("sess-spawn");
    store
        .insert_spawning_session(spawning_session(&spawning, "/work"))
        .await
        .unwrap();

    // A session is listed from the moment its first send is accepted — the
    // eager `spawning` row, before any hook — so the browser can focus it
    // right away. It has no activity, so it keys on its own (just-now)
    // `created_at` and sorts above the older active session.
    let page = store.list_sessions_page(None, 10).await.unwrap();
    assert_eq!(page_ids(&page), vec!["sess-spawn", "sess-live"]);
    let spawning_row = page.iter().find(|(s, _)| s.id == spawning).unwrap();
    assert_eq!(spawning_row.0.status, SessionStatus::Spawning);

    // Activation (the first hook) only changes the status; the row stays where
    // it already was.
    store
        .register_session(NewSession {
            id: spawning.clone(),
            cwd: "/work".into(),
            transcript_path: "/tmp/spawn.jsonl".into(),
            branch_at_launch: None,
            repo_root: None,
            repository_display_name: None,
        })
        .await
        .unwrap();
    let page = store.list_sessions_page(None, 10).await.unwrap();
    assert_eq!(page_ids(&page), vec!["sess-spawn", "sess-live"]);
    let activated = page.iter().find(|(s, _)| s.id == spawning).unwrap();
    assert_eq!(activated.0.status, SessionStatus::Active);
}

#[tokio::test]
async fn list_sessions_page_signals_more_via_full_page_only() {
    let store = SqliteStore::open_in_memory().unwrap();
    session_active_at(&store, "sess-a", "2026-02-01T00:00:00Z").await;
    session_active_at(&store, "sess-b", "2026-01-01T00:00:00Z").await;

    // A full page (returned count == limit) signals more may follow; the store
    // returns exactly `limit` rows. A short/last page returns fewer.
    let full = store.list_sessions_page(None, 2).await.unwrap();
    assert_eq!(full.len(), 2, "a full page returns exactly the limit");

    let short = store.list_sessions_page(None, 10).await.unwrap();
    assert_eq!(short.len(), 2, "a last page returns fewer than the limit");
}

/// Set a session row's `opened_at` directly, so the order the open head sorts
/// on is fully controlled regardless of wall-clock registration.
async fn set_opened_at(store: &SqliteStore, id: &str, opened_at: &str) {
    let conn = store.conn.lock().await;
    let changed = conn
        .execute(
            "UPDATE session SET opened_at = ?1 WHERE id = ?2",
            rusqlite::params![opened_at, id],
        )
        .unwrap();
    assert_eq!(changed, 1, "set_opened_at on an unknown session {id}");
}

/// A new session is opened as it is created: its `opened_at` is the moment
/// of its `created_at`, in the column's millisecond form, on every insert.
#[tokio::test]
async fn a_new_session_is_opened_when_it_is_created() {
    let store = SqliteStore::open_in_memory().unwrap();
    let (registered, _) = store
        .register_session(new_session_with("sess-hook"))
        .await
        .unwrap();
    let spawning = SessionId::from("sess-spawn");
    let (inserted, _) = store
        .insert_spawning_session(spawning_session(&spawning, "/work"))
        .await
        .unwrap();
    let read = store.session(&spawning).await.unwrap().unwrap();
    for session in [registered, inserted, read] {
        let created = session.created_at.trim_end_matches('Z');
        assert!(
            session.opened_at.starts_with(created) && session.opened_at.len() == 24,
            "opened_at {} names the moment of created_at {} in milliseconds",
            session.opened_at,
            session.created_at,
        );
    }
}

/// `list_sessions_by_ids` backs the open head of the session list: the usecase
/// knows which sessions are live and needs their rows in the order they were
/// opened, oldest first, whatever their creation time and activity. Unknown
/// ids drop out silently (a spawn reaped between the liveness snapshot and
/// this query) and an empty request is an empty answer.
#[tokio::test]
async fn list_sessions_by_ids_returns_requested_rows_in_opening_order() {
    let store = SqliteStore::open_in_memory().unwrap();
    // Opening order disagrees with both creation order (registration, here)
    // and activity order.
    session_active_at(&store, "sess-mid", "2026-02-01T00:00:00Z").await;
    session_active_at(&store, "sess-new", "2026-01-01T00:00:00Z").await;
    session_active_at(&store, "sess-old", "2026-03-01T00:00:00Z").await;
    set_opened_at(&store, "sess-old", "2025-01-01T00:00:00.000Z").await;
    set_opened_at(&store, "sess-mid", "2025-02-01T00:00:00.000Z").await;
    set_opened_at(&store, "sess-new", "2025-03-01T00:00:00.000Z").await;

    // Requested out of order, and including an id with no row.
    let rows = store
        .list_sessions_by_ids(&[
            SessionId::from("sess-new"),
            SessionId::from("sess-gone"),
            SessionId::from("sess-old"),
        ])
        .await
        .unwrap();
    assert_eq!(
        page_ids(&rows),
        vec!["sess-old", "sess-new"],
        "the requested rows come back oldest-opened first, unknown ids skipped"
    );
    // Each row carries its inline last activity, exactly as a page row does.
    assert_eq!(rows[0].1.as_deref(), Some("2026-03-01T00:00:00Z"));
    assert_eq!(rows[1].1.as_deref(), Some("2026-01-01T00:00:00Z"));

    let empty = store.list_sessions_by_ids(&[]).await.unwrap();
    assert!(empty.is_empty(), "no ids requested, no rows returned");
}

/// The open head holds its order while the conversations in it advance: new
/// activity in the older session does not move it below the newer one, while
/// the recency-ordered page stream does reorder on the same activity.
#[tokio::test]
async fn list_sessions_by_ids_keeps_opening_order_as_activity_arrives() {
    let store = SqliteStore::open_in_memory().unwrap();
    session_active_at(&store, "sess-older", "2026-01-01T00:00:00Z").await;
    session_active_at(&store, "sess-newer", "2026-01-02T00:00:00Z").await;
    set_opened_at(&store, "sess-older", "2025-01-01T00:00:00.000Z").await;
    set_opened_at(&store, "sess-newer", "2025-01-02T00:00:00.000Z").await;
    let ids = [SessionId::from("sess-older"), SessionId::from("sess-newer")];

    let before = store.list_sessions_by_ids(&ids).await.unwrap();
    assert_eq!(page_ids(&before), vec!["sess-older", "sess-newer"]);

    // A later message in the older session makes it the most recently active.
    let older = SessionId::from("sess-older");
    let main = store.main_thread_id(&older).await.unwrap();
    stamp_message(
        &store,
        &older,
        main,
        "sess-older-msg-2",
        "2026-01-03T00:00:00Z",
    )
    .await;

    let after = store.list_sessions_by_ids(&ids).await.unwrap();
    assert_eq!(
        page_ids(&after),
        vec!["sess-older", "sess-newer"],
        "activity does not reorder the open head"
    );
    assert_eq!(after[0].1.as_deref(), Some("2026-01-03T00:00:00Z"));

    // The closed stream, by contrast, follows the activity.
    let page = store.list_sessions_page(None, 10).await.unwrap();
    assert_eq!(page_ids(&page), vec!["sess-older", "sess-newer"]);
}

/// The two reads the session list is assembled from, as the usecase assembles
/// it: the open sessions by id, in the order they were opened, and the closed
/// ones from the recency stream with the open ones dropped. Recording that a
/// session was opened again — a resume — lists it after every session opened
/// before it, rather than back at its first opening's place; the closed ones
/// follow the open ones, most recently active first.
#[tokio::test]
async fn a_resumed_session_is_listed_after_every_session_opened_before_it() {
    let store = SqliteStore::open_in_memory().unwrap();
    for (id, opened_at, activity_at) in [
        ("sess-a", "2025-01-01T00:00:00.000Z", "2026-01-05T00:00:00Z"),
        ("sess-b", "2025-01-02T00:00:00.000Z", "2026-01-04T00:00:00Z"),
        ("sess-c", "2025-01-03T00:00:00.000Z", "2026-01-03T00:00:00Z"),
        ("sess-d", "2025-01-04T00:00:00.000Z", "2026-01-01T00:00:00Z"),
        ("sess-e", "2025-01-05T00:00:00.000Z", "2026-01-02T00:00:00Z"),
    ] {
        session_active_at(&store, id, activity_at).await;
        set_opened_at(&store, id, opened_at).await;
    }
    let open = [
        SessionId::from("sess-a"),
        SessionId::from("sess-b"),
        SessionId::from("sess-c"),
    ];
    let list = |open: Vec<String>, page: Vec<String>| {
        let closed = page.into_iter().filter(|id| !open.contains(id));
        open.iter().cloned().chain(closed).collect::<Vec<_>>()
    };

    let before = list(
        page_ids(&store.list_sessions_by_ids(&open).await.unwrap()),
        page_ids(&store.list_sessions_page(None, 10).await.unwrap()),
    );
    assert_eq!(
        before,
        vec!["sess-a", "sess-b", "sess-c", "sess-e", "sess-d"]
    );

    // `sess-a` is closed and resumed: only the resume writes to its row, and
    // it is open again afterwards.
    store
        .record_session_opened(&SessionId::from("sess-a"))
        .await
        .unwrap();
    let after = list(
        page_ids(&store.list_sessions_by_ids(&open).await.unwrap()),
        page_ids(&store.list_sessions_page(None, 10).await.unwrap()),
    );
    assert_eq!(
        after,
        vec!["sess-b", "sess-c", "sess-a", "sess-e", "sess-d"],
        "the resumed session follows every open one; the closed ones follow by recency"
    );
}
