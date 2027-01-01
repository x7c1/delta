//! When each board id was last seen, and the start-up sweep that removes what
//! the store keeps by the ids not seen for the retention period.

use delta_model::{BoardId, CommentAuthor, CommentBody, CommentTarget, NodeMention, OpDescription};
use delta_model::{DiscussionId, SessionId};
use delta_time::Instant;
use delta_usecase::{BoardChangeAuthor, NewComment, UNSEEN_BOARD_RETENTION_DAYS};

use super::super::SqliteStore;
use super::new_session_with;

/// The annex tables' rows of `board`: `[board_discussion, board_comment,
/// board_layout, board_change, board_change_cursor]`.
pub(super) async fn annex_rows(store: &SqliteStore, board: &str) -> [i64; 5] {
    let conn = store.conn.lock().await;
    let count = |sql: &str| -> i64 { conn.query_row(sql, [board], |row| row.get(0)).unwrap() };
    [
        count("SELECT COUNT(*) FROM board_discussion WHERE board_id = ?1"),
        count(
            "SELECT COUNT(*) FROM board_comment WHERE discussion_id IN
               (SELECT id FROM board_discussion WHERE board_id = ?1)",
        ),
        count("SELECT COUNT(*) FROM board_layout WHERE board_id = ?1"),
        count("SELECT COUNT(*) FROM board_change WHERE board_id = ?1"),
        count("SELECT COUNT(*) FROM board_change_cursor WHERE board_id = ?1"),
    ]
}

/// Keep one row of every annex table for `board`, through the store's own
/// writes, in a store where the session `sess-1` is registered.
pub(super) async fn keep_annex_rows(store: &SqliteStore, board: &str) {
    let board_id = BoardId::from(board);
    let session = SessionId::from("sess-1");
    store
        .start_discussion(
            &board_id,
            &DiscussionId::from(format!("t-{board}").as_str()),
            &CommentTarget::Node("n".into()),
            NewComment {
                author: CommentAuthor::Person,
                session_id: &session,
                body: &CommentBody::parse("a comment".to_owned()).unwrap(),
            },
        )
        .await
        .unwrap();
    store
        .put_board_layout(&board_id, "elk-layered/1", "{}")
        .await
        .unwrap();
    let op = OpDescription::NodeAdded {
        node: NodeMention {
            id: "n".into(),
            label: "N".to_owned(),
        },
        note: None,
        lane: None,
        group: None,
    };
    store
        .record_board_changes(&board_id, &session, BoardChangeAuthor::Person, &[op])
        .await
        .unwrap();
    // Reading the changes leaves the session's cursor.
    store
        .read_board_changes(&session, &board_id, true)
        .await
        .unwrap();
}

/// The seen time recorded for `board`, if any.
pub(super) async fn seen_at(store: &SqliteStore, board: &str) -> Option<String> {
    use rusqlite::OptionalExtension;
    let conn = store.conn.lock().await;
    conn.query_row(
        "SELECT seen_at FROM board_seen WHERE board_id = ?1",
        [board],
        |row| row.get(0),
    )
    .optional()
    .unwrap()
}

/// Put `board`'s seen time `days` days in the past.
async fn seen_days_ago(store: &SqliteStore, board: &str, days: i64) {
    let at = delta_model::iso8601_utc(Instant::now().checked_sub_days(days).unwrap());
    let conn = store.conn.lock().await;
    let changed = conn
        .execute(
            "UPDATE board_seen SET seen_at = ?2 WHERE board_id = ?1",
            [board, at.as_str()],
        )
        .unwrap();
    assert_eq!(changed, 1, "{board} has a seen time");
}

async fn store() -> SqliteStore {
    let store = SqliteStore::open_in_memory().unwrap();
    store
        .register_session(new_session_with("sess-1"))
        .await
        .unwrap();
    store
}

fn ids(raw: &[&str]) -> Vec<BoardId> {
    raw.iter().map(|id| BoardId::from(*id)).collect()
}

#[tokio::test]
async fn marking_boards_seen_records_the_time_and_refreshes_only_an_old_one() {
    let store = store().await;
    let before = delta_model::iso8601_utc(Instant::now());

    store.mark_boards_seen(&ids(&["b-1", "b-2"])).await.unwrap();
    for board in ["b-1", "b-2"] {
        let at = seen_at(&store, board).await.expect("recorded");
        assert!(at >= before, "{board} seen at {at}, before {before}");
    }
    assert_eq!(seen_at(&store, "b-3").await, None);

    // Seen less than a day ago (a time in the future stands for it): marking
    // again keeps the time it has, writing nothing.
    let recent = "2999-01-01T00:00:00Z";
    {
        let conn = store.conn.lock().await;
        conn.execute(
            "UPDATE board_seen SET seen_at = ?1 WHERE board_id = 'b-1'",
            [recent],
        )
        .unwrap();
    }
    store.mark_boards_seen(&ids(&["b-1"])).await.unwrap();
    assert_eq!(seen_at(&store, "b-1").await.as_deref(), Some(recent));

    // Seen days ago: marking again moves it to now.
    seen_days_ago(&store, "b-2", 2).await;
    store.mark_boards_seen(&ids(&["b-2"])).await.unwrap();
    assert!(seen_at(&store, "b-2").await.unwrap() >= before);

    // Nothing to mark is not an error.
    store.mark_boards_seen(&[]).await.unwrap();
}

#[tokio::test]
async fn the_sweep_removes_every_annex_row_of_an_id_unseen_for_the_period() {
    let store = store().await;
    for board in ["b-gone", "b-kept", "b-recent"] {
        keep_annex_rows(&store, board).await;
    }
    store
        .mark_boards_seen(&ids(&["b-gone", "b-kept", "b-recent"]))
        .await
        .unwrap();
    seen_days_ago(&store, "b-gone", UNSEEN_BOARD_RETENTION_DAYS + 1).await;
    seen_days_ago(&store, "b-kept", UNSEEN_BOARD_RETENTION_DAYS - 1).await;

    let removed = store
        .forget_unseen_boards(UNSEEN_BOARD_RETENTION_DAYS)
        .await
        .unwrap();

    assert_eq!(removed, 1);
    assert_eq!(annex_rows(&store, "b-gone").await, [0; 5]);
    assert_eq!(seen_at(&store, "b-gone").await, None);
    for board in ["b-kept", "b-recent"] {
        assert_eq!(annex_rows(&store, board).await, [1; 5], "{board}");
        assert!(seen_at(&store, board).await.is_some(), "{board}");
    }
}

/// Rows kept by an id that has no seen time count as seen at the sweep, so
/// they are kept, and the id gains a time to be judged by later.
#[tokio::test]
async fn the_sweep_keeps_an_id_without_a_seen_time_and_gives_it_one() {
    let store = store().await;
    keep_annex_rows(&store, "b-unmarked").await;
    assert_eq!(seen_at(&store, "b-unmarked").await, None);

    let removed = store
        .forget_unseen_boards(UNSEEN_BOARD_RETENTION_DAYS)
        .await
        .unwrap();

    assert_eq!(removed, 0);
    assert_eq!(annex_rows(&store, "b-unmarked").await, [1; 5]);
    assert!(seen_at(&store, "b-unmarked").await.is_some());
}
