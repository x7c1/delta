//! The forward migration of v21, which records when each board id was last
//! seen: the board ids a database already keeps something by count as seen
//! when it runs, so the next sweep removes none of them.

use delta_time::Instant;
use delta_usecase::UNSEEN_BOARD_RETENTION_DAYS;

use super::super::super::SqliteStore;
use super::super::new_session;
use super::super::seen_boards::{annex_rows, keep_annex_rows, seen_at};
use super::downgrade::downgrade_sql;
use super::read_user_version;

#[tokio::test]
async fn a_v20_databases_boards_count_as_seen_at_the_migration_and_are_kept() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v20.sqlite");
    let path_str = path.to_str().unwrap();

    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        // Rows kept before v21, some of them long ago: what the migration
        // seeds from is that the rows exist, not when they were written.
        for board in ["b-old", "b-other"] {
            keep_annex_rows(&store, board).await;
        }
        let conn = store.conn.lock().await;
        conn.execute_batch(
            "UPDATE board_change SET recorded_at = '2020-01-01T00:00:00Z';
             UPDATE board_layout SET updated_at = '2020-01-01T00:00:00Z';",
        )
        .unwrap();
        conn.execute_batch(&downgrade_sql(20)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 20);

    let before = delta_model::iso8601_utc(Instant::now());
    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);
    let after = delta_model::iso8601_utc(Instant::now());
    for board in ["b-old", "b-other"] {
        let at = seen_at(&store, board).await.expect("seeded");
        assert!(
            before <= at && at <= after,
            "{board} seen at {at}, not at the migration ({before} to {after})"
        );
    }

    let removed = store
        .forget_unseen_boards(UNSEEN_BOARD_RETENTION_DAYS)
        .await
        .unwrap();
    assert_eq!(removed, 0);
    for board in ["b-old", "b-other"] {
        assert_eq!(annex_rows(&store, board).await, [1; 5], "{board}");
    }
}
