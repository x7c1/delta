//! The forward migration of the v20 awaited repository: additive, so a
//! database from before it keeps every session as it was.

use delta_model::{AgentProvider, SessionId, SessionStatus};
use delta_usecase::{PreparingSession, RepositoryRef};

use super::super::super::SqliteStore;
use super::super::{new_session, spawning_session};
use super::downgrade::downgrade_sql;
use super::read_user_version;

/// A database stamped 19 is migrated forward without a snapshot (the step is
/// additive): its sessions keep their statuses — a spawning one still reads
/// spawning, since it waits for no clone — and a preparing session can be
/// written right after.
#[tokio::test]
async fn a_v19_database_gains_the_awaited_repository_and_keeps_its_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v19.sqlite");
    let path_str = path.to_str().unwrap();
    let spawning = SessionId::from("spawn-1");

    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        store
            .insert_spawning_session(spawning_session(&spawning, "/work"))
            .await
            .unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(19)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 19);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);
    let backups: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_name().to_string_lossy().contains(".bak-"))
        .collect();
    assert!(backups.is_empty(), "an additive step takes no snapshot");

    assert_eq!(
        store
            .session(&SessionId::from("sess-1"))
            .await
            .unwrap()
            .unwrap()
            .status,
        SessionStatus::Active
    );
    assert_eq!(
        store.session(&spawning).await.unwrap().unwrap().status,
        SessionStatus::Spawning
    );

    let preparing = SessionId::from("prep-1");
    store
        .insert_preparing_session(PreparingSession {
            id: &preparing,
            clone_path: "/home/delta/repos/x7c1/delta",
            repository: &RepositoryRef {
                owner: "x7c1".to_owned(),
                name: "delta".to_owned(),
            },
            provider: AgentProvider::Claude,
            pull_request_number: None,
        })
        .await
        .unwrap();
    assert_eq!(
        store.session(&preparing).await.unwrap().unwrap().status,
        SessionStatus::Preparing
    );
}
