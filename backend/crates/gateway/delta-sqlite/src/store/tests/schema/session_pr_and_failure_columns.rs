//! The forward migrations of v7 and v9, which added the session's
//! `pull_request_number` and `failure_reason`: the sessions a database already
//! holds read back with the new column NULL, and the column is usable after.

use delta_model::SessionId;
use delta_usecase::SpawningSession;

use super::super::super::SqliteStore;
use super::super::{new_session, spawning_session};
use super::downgrade::downgrade_sql;
use super::read_user_version;

/// A database written at version 6 — the generation before the session's
/// PR-origin column — is migrated forward on open: `pull_request_number`
/// arrives, the file is re-stamped, and the session that was already there
/// reads back with the column NULL. There is no backfill, so "this row predates
/// the column" and "this session was not started from a PR" are deliberately
/// the same value, and the navigator renders both as an empty slot.
#[tokio::test]
async fn a_v6_database_gains_pull_request_number_and_keeps_its_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v6.sqlite");
    let path_str = path.to_str().unwrap();

    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(6)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 6);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let session = store
        .session(&SessionId::from("sess-1"))
        .await
        .unwrap()
        .expect("the pre-existing session survives the migration");
    assert_eq!(session.cwd, "/work", "and keeps everything it had");
    assert_eq!(
        session.pull_request_number, None,
        "a row that predates the column reads NULL, never a fabricated number"
    );

    // The new column is usable: a spawn started from a PR records its number
    // and reads it straight back through the normal path.
    let (spawned, _main) = store
        .insert_spawning_session(SpawningSession {
            repository_display_name: Some("x7c1/delta"),
            pull_request_number: Some(138),
            ..spawning_session(&SessionId::from("sess-2"), "/work")
        })
        .await
        .unwrap();
    assert_eq!(spawned.pull_request_number, Some(138));
    assert_eq!(
        store
            .session(&SessionId::from("sess-2"))
            .await
            .unwrap()
            .unwrap()
            .pull_request_number,
        Some(138),
    );
}

/// A database written at version 8 — the generation before the session's
/// failure reason — is migrated forward on open: `failure_reason` arrives, the
/// file is re-stamped, and the session that was already there reads back with
/// the column NULL. There is no backfill, so "this row predates the column" and
/// "Delta never heard why this launch ended" are deliberately the same value,
/// which the failed session's screen renders as the same sentence.
#[tokio::test]
async fn a_v8_database_gains_failure_reason_and_keeps_its_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v8.sqlite");
    let path_str = path.to_str().unwrap();

    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(8)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 8);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let session = store
        .session(&SessionId::from("sess-1"))
        .await
        .unwrap()
        .expect("the pre-existing session survives the migration");
    assert_eq!(session.cwd, "/work", "and keeps everything it had");
    assert_eq!(
        session.failure_reason, None,
        "a row that predates the column reads NULL, never a fabricated cause"
    );

    // The new column is usable through the normal write path: a launch that
    // never bound records its cause with the status and reads it straight back.
    let failed_id = SessionId::from("sess-2");
    store
        .insert_spawning_session(spawning_session(&failed_id, "/work"))
        .await
        .unwrap();
    store
        .mark_session_failed(&failed_id, Some("git error: worktree add failed"))
        .await
        .unwrap();
    assert_eq!(
        store
            .session(&failed_id)
            .await
            .unwrap()
            .unwrap()
            .failure_reason
            .as_deref(),
        Some("git error: worktree add failed"),
    );
}
