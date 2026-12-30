//! The startup gate. The cases below are the contract from the compatibility
//! policy doc (subdomain 1): a fresh DB is built by replaying the ladder and
//! stamped current; a current DB opens with nothing applied; a pre-gate v0.1.0
//! DB, a DB stamped below the ladder's baseline, and a DB from a newer binary
//! are all refused with an error naming `make reset`.

use delta_model::SessionId;

use super::super::super::SqliteStore;
use super::super::new_session;
use super::{backup_files, read_user_version};

#[tokio::test]
async fn schema_gate_stamps_a_fresh_database_with_the_current_version() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("fresh.sqlite");
    let path_str = path.to_str().unwrap();

    // Sanity: the file does not exist yet, so the open is genuinely creating
    // it. `user_version` defaults to 0 on a brand-new SQLite file.
    assert!(!path.exists());

    let store = SqliteStore::open(path_str).unwrap();
    // The store works as usual — the whole ladder replayed, so the schema is
    // there.
    store.register_session(new_session()).await.unwrap();
    drop(store);

    // The replay runs the ladder's destructive steps too, but over nothing
    // that could be lost: an install must not find a snapshot of an empty
    // database sitting next to its brand-new one.
    assert!(
        backup_files(dir.path()).is_empty(),
        "a fresh database is never snapshotted: {:?}",
        backup_files(dir.path()),
    );

    // The last step stamped the file current, so a re-open takes the match path.
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);
    let reopened = SqliteStore::open(path_str).unwrap();
    let again = reopened.session(&SessionId::from("sess-1")).await.unwrap();
    assert!(again.is_some(), "the stamped DB re-opens normally");
}

/// A database already at the current version must be opened with nothing
/// applied: no step runs, no snapshot is written, and the stamp is left alone.
/// This is what makes the migration machinery safe to land inert.
#[tokio::test]
async fn schema_gate_opens_a_current_database_without_applying_anything() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("current.sqlite");
    let path_str = path.to_str().unwrap();

    // First open replays the ladder; a second open is the match branch.
    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
    }
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let store = SqliteStore::open(path_str).unwrap();
    let session = store
        .session(&SessionId::from("sess-1"))
        .await
        .unwrap()
        .expect("the registered session survives a re-open");
    assert_eq!(session.id.as_str(), "sess-1");
    drop(store);

    assert_eq!(
        read_user_version(path_str),
        crate::SCHEMA_VERSION,
        "the version is not rewritten on the match path"
    );
    assert!(
        backup_files(dir.path()).is_empty(),
        "an up-to-date database is never snapshotted: {:?}",
        backup_files(dir.path()),
    );
}

/// A `user_version = 0` database that already has delta's tables predates the
/// gate entirely. Its real shape is unknown, so the baseline cannot be replayed
/// onto it and there is no version to migrate forward from: refuse to open,
/// naming `make reset`.
#[tokio::test]
async fn schema_gate_refuses_a_pre_gate_v0_1_0_database() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("legacy.sqlite");
    let path_str = path.to_str().unwrap();

    // Build a "shipped-as-v0.1.0" DB: open it through the store, write some
    // overlay state, then reset `user_version` to 0 so the file looks exactly
    // like one created before the gate landed. The `session` table is present,
    // which is the marker the refusal keys off.
    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch("PRAGMA user_version = 0").unwrap();
    }
    assert_eq!(read_user_version(path_str), 0);

    let err = match SqliteStore::open(path_str) {
        Ok(_) => panic!("expected an unstamped overlay to be refused"),
        Err(err) => err,
    };
    assert!(
        matches!(err, crate::Error::UnstampedOverlay),
        "expected UnstampedOverlay, got {err:?}"
    );
    // The error's `Display` is what reaches the user — it must name
    // `make reset` so the remediation is obvious without consulting docs.
    let rendered = err.to_string();
    assert!(
        rendered.contains("make reset"),
        "error message must name `make reset`: {rendered}"
    );

    // Nothing was written on the way out: the refusal happens before any step.
    assert_eq!(read_user_version(path_str), 0);
    assert!(backup_files(dir.path()).is_empty());
}

/// A database stamped *below* the ladder's oldest step — v0.2.x and v0.3.0 both
/// shipped stamping 1 — has no step that carries it forward, because those
/// generations were squashed into the baseline rather than reconstructed.
/// Replaying the baseline over it would apply nothing (`IF NOT EXISTS` over
/// tables that already exist) and then stamp the older shape as current, so the
/// gate refuses it instead, naming `make reset`.
#[tokio::test]
async fn schema_gate_refuses_a_database_older_than_the_ladders_baseline() {
    let baseline = crate::migrations::registry()[0].to_version;
    assert!(
        baseline > 1,
        "this case only exists while the ladder starts above 1",
    );
    let stale = baseline - 1;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("stale.sqlite");
    let path_str = path.to_str().unwrap();

    // Build a database with delta's tables and stamp it one generation below the
    // baseline, the way a v0.3.0 overlay reaches this binary.
    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&format!("PRAGMA user_version = {stale}"))
            .unwrap();
    }

    let err = match SqliteStore::open(path_str) {
        Ok(_) => panic!("expected a pre-baseline overlay to be refused"),
        Err(err) => err,
    };
    match &err {
        crate::Error::PreBaselineOverlay {
            found,
            baseline: reported,
        } => {
            assert_eq!(*found, stale);
            assert_eq!(*reported, baseline);
        }
        other => panic!("expected PreBaselineOverlay, got {other:?}"),
    }
    let rendered = err.to_string();
    assert!(
        rendered.contains("make reset"),
        "error message must name `make reset`: {rendered}"
    );

    // Nothing was written on the way out — above all, the file was not stamped
    // current while still carrying its older shape.
    assert_eq!(read_user_version(path_str), stale);
    assert!(backup_files(dir.path()).is_empty());
}

/// A database stamped *above* this binary's version was written by a newer
/// delta. The ladder only runs forward, so this stays a hard refusal.
#[tokio::test]
async fn schema_gate_refuses_a_database_from_a_newer_binary() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("future.sqlite");
    let path_str = path.to_str().unwrap();

    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        let foreign = crate::SCHEMA_VERSION + 1;
        conn.execute_batch(&format!("PRAGMA user_version = {foreign}"))
            .unwrap();
    }

    let err = match SqliteStore::open(path_str) {
        Ok(_) => panic!("expected a newer version to be refused"),
        Err(err) => err,
    };
    match &err {
        crate::Error::SchemaMismatch { found, expected } => {
            assert_eq!(*expected, crate::SCHEMA_VERSION);
            assert_eq!(*found, crate::SCHEMA_VERSION + 1);
        }
        other => panic!("expected SchemaMismatch, got {other:?}"),
    }
    let rendered = err.to_string();
    assert!(
        rendered.contains("make reset"),
        "error message must name `make reset`: {rendered}"
    );
}
