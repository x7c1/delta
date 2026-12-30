//! The forward migration of the v22 opening time: every session is
//! backfilled from its own creation time, so the open head of the session
//! list keeps the relative order the creation time gave it.

use delta_model::SessionId;

use super::super::super::SqliteStore;
use super::super::{new_session_with, spawning_session};
use super::downgrade::downgrade_sql;
use super::read_user_version;

/// A database stamped 21 is migrated forward without a snapshot (the step is
/// additive): `opened_at` arrives on every session, filled in from its
/// `created_at` in the column's millisecond form, so the sessions are opened
/// in the order they were created — whatever order they were inserted or
/// last active in — and a session resumed after the upgrade is listed after
/// all of them.
#[tokio::test]
async fn a_v21_database_gains_the_opening_time_backfilled_from_creation() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v21.sqlite");
    let path_str = path.to_str().unwrap();
    let ids = [
        SessionId::from("sess-late"),
        SessionId::from("sess-early"),
        SessionId::from("spawn-mid"),
    ];

    {
        let store = SqliteStore::open(path_str).unwrap();
        store
            .register_session(new_session_with("sess-late"))
            .await
            .unwrap();
        store
            .register_session(new_session_with("sess-early"))
            .await
            .unwrap();
        store
            .insert_spawning_session(spawning_session(&ids[2], "/work"))
            .await
            .unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(
            "UPDATE session SET created_at = '2026-03-01T00:00:00Z' WHERE id = 'sess-late';
             UPDATE session SET created_at = '2026-01-01T00:00:00Z' WHERE id = 'sess-early';
             UPDATE session SET created_at = '2026-02-01T00:00:00Z' WHERE id = 'spawn-mid';",
        )
        .unwrap();
        conn.execute_batch(&downgrade_sql(21)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 21);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);
    let backups: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_name().to_string_lossy().contains(".bak-"))
        .collect();
    assert!(backups.is_empty(), "an additive step takes no snapshot");

    let rows = store.list_sessions_by_ids(&ids).await.unwrap();
    let opened: Vec<(&str, &str)> = rows
        .iter()
        .map(|(session, _)| (session.id.as_str(), session.opened_at.as_str()))
        .collect();
    assert_eq!(
        opened,
        vec![
            ("sess-early", "2026-01-01T00:00:00.000Z"),
            ("spawn-mid", "2026-02-01T00:00:00.000Z"),
            ("sess-late", "2026-03-01T00:00:00.000Z"),
        ],
        "each session is opened at its own creation time, in creation order"
    );

    // The column keeps being written through the normal path: a resume after
    // the upgrade lists the session after every one opened before it.
    store.record_session_opened(&ids[1]).await.unwrap();
    let rows = store.list_sessions_by_ids(&ids).await.unwrap();
    let order: Vec<_> = rows.iter().map(|(s, _)| s.id.as_str()).collect();
    assert_eq!(order, vec!["spawn-mid", "sess-late", "sess-early"]);
}
