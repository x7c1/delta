//! A session started from a repository Delta has no clone of: stored
//! preparing, launched once the clone is ready, and failed at boot when a
//! previous process left it waiting.

use delta_model::{AgentProvider, SessionId, SessionStatus};
use delta_usecase::{PreparingSession, RepositoryRef, SpawningSession};

use super::super::super::SqliteStore;

fn repository() -> RepositoryRef {
    RepositoryRef {
        owner: "x7c1".to_owned(),
        name: "delta".to_owned(),
    }
}

async fn insert_preparing(store: &SqliteStore, id: &SessionId) {
    store
        .insert_preparing_session(PreparingSession {
            id,
            clone_path: "/home/delta/repos/x7c1/delta",
            repository: &repository(),
            provider: AgentProvider::Claude,
            pull_request_number: Some(12),
        })
        .await
        .unwrap();
}

#[tokio::test]
async fn a_preparing_session_reads_preparing_with_the_clone_as_its_directory() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = SessionId::from("prep-1");

    let (inserted, main) = store
        .insert_preparing_session(PreparingSession {
            id: &id,
            clone_path: "/home/delta/repos/x7c1/delta",
            repository: &repository(),
            provider: AgentProvider::Claude,
            pull_request_number: Some(12),
        })
        .await
        .unwrap();

    assert_eq!(inserted.status, SessionStatus::Preparing);
    let stored = store.session(&id).await.unwrap().unwrap();
    assert_eq!(stored.status, SessionStatus::Preparing);
    assert_eq!(stored.cwd, "/home/delta/repos/x7c1/delta");
    assert_eq!(
        stored.requested_workdir.as_deref(),
        Some("/home/delta/repos/x7c1/delta")
    );
    assert_eq!(
        stored.repository_display_name.as_deref(),
        Some("x7c1/delta")
    );
    assert_eq!(stored.pull_request_number, Some(12));
    assert_eq!(store.main_thread_id(&id).await.unwrap(), main);
    let listed = store
        .list_sessions_by_ids(std::slice::from_ref(&id))
        .await
        .unwrap();
    assert_eq!(listed[0].0.status, SessionStatus::Preparing);
}

#[tokio::test]
async fn launching_a_prepared_session_writes_the_launch_snapshot_and_reads_spawning() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = SessionId::from("prep-1");
    insert_preparing(&store, &id).await;

    store
        .launch_prepared_session(SpawningSession {
            id: &id,
            cwd: "/worktrees/x7c1-delta-prep-1",
            branch_at_launch: Some("delta-prep-1"),
            repo_root: Some("/home/delta/repos/x7c1/delta"),
            requested_workdir: Some("/home/delta/repos/x7c1/delta"),
            repository_display_name: Some("x7c1/delta"),
            provider: AgentProvider::Claude,
            pull_request_number: Some(12),
        })
        .await
        .unwrap();

    let stored = store.session(&id).await.unwrap().unwrap();
    assert_eq!(stored.status, SessionStatus::Spawning);
    assert_eq!(stored.cwd, "/worktrees/x7c1-delta-prep-1");
    assert_eq!(stored.branch_at_launch.as_deref(), Some("delta-prep-1"));
    assert_eq!(
        stored.repo_root.as_deref(),
        Some("/home/delta/repos/x7c1/delta")
    );
}

#[tokio::test]
async fn a_failed_preparing_session_reads_failed() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = SessionId::from("prep-1");
    insert_preparing(&store, &id).await;

    store
        .mark_session_failed(&id, Some("could not clone x7c1/delta"))
        .await
        .unwrap();

    let stored = store.session(&id).await.unwrap().unwrap();
    assert_eq!(stored.status, SessionStatus::Failed);
    assert_eq!(
        stored.failure_reason.as_deref(),
        Some("could not clone x7c1/delta")
    );
}

#[tokio::test]
async fn activating_a_preparing_session_before_its_launch_is_refused() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = SessionId::from("prep-1");
    insert_preparing(&store, &id).await;

    // Activation flips `'spawning'` to `'active'`; on a row that still names
    // the clone it waits for, the column's CHECK refuses it.
    let activated = store
        .set_provider_ids(&id, Some("provider-session"), None)
        .await;

    assert!(activated.is_err(), "a preparing row must not activate");
    let stored = store.session(&id).await.unwrap().unwrap();
    assert_eq!(stored.status, SessionStatus::Preparing);
}

#[tokio::test]
async fn the_boot_sweep_fails_only_the_preparing_sessions_and_keeps_their_sends() {
    let store = SqliteStore::open_in_memory().unwrap();
    let preparing = SessionId::from("prep-1");
    insert_preparing(&store, &preparing).await;
    let main = store.main_thread_id(&preparing).await.unwrap();
    store
        .enqueue_queued_send(&preparing, main, None, "first", None)
        .await
        .unwrap();
    let spawning = SessionId::from("spawn-1");
    store
        .insert_spawning_session(super::super::spawning_session(&spawning, "/work"))
        .await
        .unwrap();

    let failed = store
        .fail_interrupted_preparations("interrupted")
        .await
        .unwrap();

    assert_eq!(failed, vec![preparing.clone()]);
    let stored = store.session(&preparing).await.unwrap().unwrap();
    assert_eq!(stored.status, SessionStatus::Failed);
    assert_eq!(stored.failure_reason.as_deref(), Some("interrupted"));
    assert_eq!(store.open_sends(&preparing).await.unwrap().len(), 1);
    assert_eq!(
        store.session(&spawning).await.unwrap().unwrap().status,
        SessionStatus::Spawning,
        "a spawning session is not the sweep's"
    );
}

#[tokio::test]
async fn the_prunable_status_filter_tells_preparing_from_spawning() {
    let store = SqliteStore::open_in_memory().unwrap();
    let preparing = SessionId::from("prep-1");
    insert_preparing(&store, &preparing).await;
    let spawning = SessionId::from("spawn-1");
    store
        .insert_spawning_session(super::super::spawning_session(&spawning, "/work"))
        .await
        .unwrap();

    let until = "9999-01-01T00:00:00Z";
    assert_eq!(
        store
            .list_prunable_sessions(until, &[SessionStatus::Preparing])
            .await
            .unwrap(),
        vec![preparing]
    );
    assert_eq!(
        store
            .list_prunable_sessions(until, &[SessionStatus::Spawning])
            .await
            .unwrap(),
        vec![spawning]
    );
}

#[tokio::test]
async fn a_repository_is_awaited_only_while_a_session_prepares_its_clone() {
    let store = SqliteStore::open_in_memory().unwrap();
    let awaited = |owner: &'static str, repo: &'static str| {
        let store = &store;
        async move {
            store
                .sessions_awaiting_repository(owner, repo)
                .await
                .unwrap()
                .into_iter()
                .map(|session| session.id)
                .collect::<Vec<_>>()
        }
    };
    assert!(awaited("x7c1", "delta").await.is_empty(), "no session yet");

    let preparing = SessionId::from("prep-1");
    insert_preparing(&store, &preparing).await;
    assert_eq!(awaited("x7c1", "delta").await, vec![preparing.clone()]);
    assert_eq!(
        awaited("X7C1", "Delta").await,
        vec![preparing.clone()],
        "GitHub names ignore case"
    );
    assert!(awaited("x7c1", "coffret").await.is_empty());

    // Launched: the row names the clone as its `repo_root` from here on.
    store
        .launch_prepared_session(SpawningSession {
            id: &preparing,
            cwd: "/worktrees/x7c1-delta-prep-1",
            branch_at_launch: Some("delta-prep-1"),
            repo_root: Some("/home/delta/repos/x7c1/delta"),
            requested_workdir: Some("/home/delta/repos/x7c1/delta"),
            repository_display_name: Some("x7c1/delta"),
            provider: AgentProvider::Claude,
            pull_request_number: None,
        })
        .await
        .unwrap();
    assert!(awaited("x7c1", "delta").await.is_empty());

    // Failed: the awaited repository stays on the row as a record only.
    let failed = SessionId::from("prep-2");
    insert_preparing(&store, &failed).await;
    store
        .mark_session_failed(&failed, Some("could not clone x7c1/delta"))
        .await
        .unwrap();
    assert!(awaited("x7c1", "delta").await.is_empty());
}
