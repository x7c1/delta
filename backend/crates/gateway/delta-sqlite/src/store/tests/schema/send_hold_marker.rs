//! The forward migration of v6, which renamed the send table's hold marker to
//! `held_at`: a send already held comes back held.

use delta_model::{SendStatus, SessionId};

use super::super::super::SqliteStore;
use super::super::new_session;
use super::downgrade::downgrade_sql;
use super::{backup_files, read_user_version};

/// A database written at version 5 — the generation before the hold marker was
/// renamed — is migrated forward on open: the marker column becomes
/// `send.held_at`, and a row that was already held comes back held, with the
/// stamp it was held with and still out of the automatic dispatch path.
///
/// This is the ladder's first *destructive* step, so the upgrade also leaves
/// the pre-migration snapshot behind — the copy that makes a rewrite of an
/// existing shape recoverable if it turns out to have been wrong.
#[tokio::test]
async fn a_v5_database_renames_the_hold_marker_and_keeps_a_held_row_held() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v5.sqlite");
    let path_str = path.to_str().unwrap();

    // Build a v5 file holding a parked send, then undo the rename so the file
    // is exactly what the previous generation left behind.
    let stamp = {
        let store = SqliteStore::open(path_str).unwrap();
        let (session, main) = store.register_session(new_session()).await.unwrap();
        let dispatched = store
            .enqueue_send(&session.id, main, None, "swallowed twice", None)
            .await
            .unwrap();
        assert!(store.hold_send_for_release(dispatched.id).await.unwrap());
        let held = store.send(dispatched.id).await.unwrap().unwrap();
        let stamp = held.held_at.expect("the row is held before the downgrade");
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(5)).unwrap();
        stamp
    };
    assert_eq!(read_user_version(path_str), 5);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let session_id = SessionId::from("sess-1");
    let open = store.open_sends(&session_id).await.unwrap();
    assert_eq!(open.len(), 1, "the held row survives the rename");
    assert_eq!(open[0].status, SendStatus::Queued);
    assert_eq!(open[0].text, "swallowed twice");
    assert_eq!(
        open[0].held_at.as_deref(),
        Some(stamp.as_str()),
        "the marker moved with the column rather than being backfilled",
    );
    assert!(
        store.next_queued_send(&session_id).await.unwrap().is_none(),
        "so the row is still skipped by the automatic dispatch",
    );

    drop(store);
    assert_eq!(
        backup_files(dir.path()),
        ["v5.sqlite.bak-v5"],
        "a destructive step snapshots the database it is about to rewrite",
    );
}
