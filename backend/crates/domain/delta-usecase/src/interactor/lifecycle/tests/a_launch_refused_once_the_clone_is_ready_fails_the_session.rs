//! A session whose launch is refused once its repository's clone is ready
//! ends `failed` with the reason and a `spawn_failed`, keeping its sends, and
//! no pane is created.

use delta_model::{SendStatus, SessionStatus};

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::SessionEvent;

#[tokio::test]
async fn a_launch_refused_once_the_clone_is_ready_fails_the_session_and_keeps_its_sends() {
    let mut start = RepositoryStart::new(FakeGhCli::blocking_clone());
    let id = start.start("first").await;
    // The launch resolves the clone's directory first; make that refuse, as it
    // does when the directory is gone by the time the clone is reported ready.
    start
        .ix
        .workspace_fake()
        .existing_dirs
        .lock()
        .unwrap()
        .clear();

    start.gh.release_clone();
    let event = start.next_spawn_failed().await;

    let SessionEvent::SpawnFailed {
        session_id,
        pane_token: None,
        reason: Some(reason),
        cancelled: false,
    } = event
    else {
        panic!("got {event:?}");
    };
    assert_eq!(session_id, id);
    assert!(reason.contains("no such directory"), "{reason}");
    let session = start.ix.store().session(&id).await.unwrap().unwrap();
    assert_eq!(session.status, SessionStatus::Failed);
    assert_eq!(session.failure_reason.as_deref(), Some(reason.as_str()));
    let sends = start.ix.store().open_sends(&id).await.unwrap();
    assert_eq!(sends.len(), 1, "the send stays with the failed session");
    assert_eq!(sends[0].status, SendStatus::Queued);
    assert!(start.ix.tmux_fake().created.lock().unwrap().is_empty());
    assert!(
        !start
            .ix
            .with_runtime(&id, |state| state.is_launching_or_pending())
            .await,
        "nothing of the launch is left behind"
    );
}
