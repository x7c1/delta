//! Closing (or removing) a session that waits for its repository's clone stops
//! the clone and removes its temporary directory when no other session waits
//! for it, and leaves it running for the others when one does.

use delta_model::SessionStatus;

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::SessionEvent;

#[tokio::test]
async fn closing_the_only_waiting_session_stops_the_clone_and_removes_its_temp_dir() {
    let start = RepositoryStart::new(FakeGhCli::blocking_clone());
    let id = start.start("first").await;
    wait_until(|| start.temp_path().exists()).await;

    let events = start.ix.close_session(&id).await.unwrap();

    assert!(
        matches!(
            events.as_slice(),
            [
                SessionEvent::SpawnFailed { session_id, pane_token: None, cancelled: true, .. },
                SessionEvent::SessionClosed { pane_token: None, .. },
            ] if session_id == &id
        ),
        "got {events:?}"
    );
    assert_eq!(start.status(&id).await, SessionStatus::Failed);
    assert_eq!(
        start.ix.store().open_sends(&id).await.unwrap().len(),
        1,
        "the send stays with the session"
    );
    wait_until(|| start.gh.clones_stopped() == 1).await;
    wait_until(|| !start.temp_path().exists()).await;
    // A stopped clone never lands, even once `gh` would have finished.
    start.gh.release_clone();
    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    assert!(
        !std::path::Path::new(&start.clone_path()).exists(),
        "the destination stays free"
    );
}

#[tokio::test]
async fn closing_one_of_two_waiting_sessions_leaves_the_clone_running_for_the_other() {
    let start = RepositoryStart::new(FakeGhCli::blocking_clone());
    let leaving = start.start("first").await;
    wait_until(|| start.gh.clone_calls().len() == 1).await;
    let staying = start.start("second").await;

    start.ix.close_session(&leaving).await.unwrap();

    assert_eq!(start.status(&leaving).await, SessionStatus::Failed);
    assert_eq!(start.status(&staying).await, SessionStatus::Preparing);
    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    assert_eq!(start.gh.clones_stopped(), 0, "the clone goes on");
    assert!(start.temp_path().exists());

    start.gh.release_clone();
    start.wait_until_pending(&staying).await;
    assert_eq!(start.status(&leaving).await, SessionStatus::Failed);
    assert_eq!(start.ix.tmux_fake().created.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn removing_the_only_waiting_session_stops_the_clone_and_deletes_the_session() {
    let start = RepositoryStart::new(FakeGhCli::blocking_clone());
    let id = start.start("first").await;
    wait_until(|| start.temp_path().exists()).await;

    start
        .ix
        .delete_session(&id)
        .await
        .expect("a preparing session can be removed");

    assert!(start.ix.store().session(&id).await.unwrap().is_none());
    wait_until(|| start.gh.clones_stopped() == 1).await;
    wait_until(|| !start.temp_path().exists()).await;
}
