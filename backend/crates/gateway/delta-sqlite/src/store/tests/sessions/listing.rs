//! The session list: the recency-ordered, cursor-paged closed stream
//! (`list_sessions_page`) and the creation-ordered open head read by id
//! (`list_sessions_by_ids`).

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

/// Set a session row's `created_at` directly, so the creation order the open
/// head sorts on is fully controlled regardless of wall-clock registration.
async fn set_created_at(store: &SqliteStore, id: &str, created_at: &str) {
    let conn = store.conn.lock().await;
    let changed = conn
        .execute(
            "UPDATE session SET created_at = ?1 WHERE id = ?2",
            rusqlite::params![created_at, id],
        )
        .unwrap();
    assert_eq!(changed, 1, "set_created_at on an unknown session {id}");
}

/// `list_sessions_by_ids` backs the open head of the session list: the usecase
/// knows which sessions are live and needs their rows in creation order,
/// newest first, whatever their activity. Unknown ids drop out silently (a
/// spawn reaped between the liveness snapshot and this query) and an empty
/// request is an empty answer.
#[tokio::test]
async fn list_sessions_by_ids_returns_requested_rows_in_creation_order() {
    let store = SqliteStore::open_in_memory().unwrap();
    // Creation order and activity order disagree: the newest-created session
    // is the least recently active.
    session_active_at(&store, "sess-mid", "2026-02-01T00:00:00Z").await;
    session_active_at(&store, "sess-new", "2026-01-01T00:00:00Z").await;
    session_active_at(&store, "sess-old", "2026-03-01T00:00:00Z").await;
    set_created_at(&store, "sess-old", "2025-01-01T00:00:00Z").await;
    set_created_at(&store, "sess-mid", "2025-02-01T00:00:00Z").await;
    set_created_at(&store, "sess-new", "2025-03-01T00:00:00Z").await;

    // Requested out of order, and including an id with no row.
    let rows = store
        .list_sessions_by_ids(&[
            SessionId::from("sess-old"),
            SessionId::from("sess-gone"),
            SessionId::from("sess-new"),
        ])
        .await
        .unwrap();
    assert_eq!(
        page_ids(&rows),
        vec!["sess-new", "sess-old"],
        "the requested rows come back newest-created first, unknown ids skipped"
    );
    // Each row carries its inline last activity, exactly as a page row does.
    assert_eq!(rows[0].1.as_deref(), Some("2026-01-01T00:00:00Z"));
    assert_eq!(rows[1].1.as_deref(), Some("2026-03-01T00:00:00Z"));

    let empty = store.list_sessions_by_ids(&[]).await.unwrap();
    assert!(empty.is_empty(), "no ids requested, no rows returned");
}

/// The open head holds its order while the conversations in it advance: new
/// activity in the older session does not lift it above the newer one, while
/// the recency-ordered page stream does reorder on the same activity.
#[tokio::test]
async fn list_sessions_by_ids_keeps_creation_order_as_activity_arrives() {
    let store = SqliteStore::open_in_memory().unwrap();
    session_active_at(&store, "sess-older", "2026-01-01T00:00:00Z").await;
    session_active_at(&store, "sess-newer", "2026-01-02T00:00:00Z").await;
    set_created_at(&store, "sess-older", "2025-01-01T00:00:00Z").await;
    set_created_at(&store, "sess-newer", "2025-01-02T00:00:00Z").await;
    let ids = [SessionId::from("sess-older"), SessionId::from("sess-newer")];

    let before = store.list_sessions_by_ids(&ids).await.unwrap();
    assert_eq!(page_ids(&before), vec!["sess-newer", "sess-older"]);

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
        vec!["sess-newer", "sess-older"],
        "activity does not reorder the open head"
    );
    assert_eq!(after[1].1.as_deref(), Some("2026-01-03T00:00:00Z"));

    // The closed stream, by contrast, follows the activity.
    let page = store.list_sessions_page(None, 10).await.unwrap();
    assert_eq!(page_ids(&page), vec!["sess-older", "sess-newer"]);
}
