//! A clone that fails leaves the session `failed` with the reason and its
//! sends; starting the session again clones again and launches.

use delta_model::{SendStatus, SessionStatus};

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::SessionEvent;

#[tokio::test]
async fn a_failed_clone_fails_the_session_and_a_retry_clones_again() {
    let mut start = RepositoryStart::new(FakeGhCli::failing_clone(
        "could not resolve host github.com",
    ));

    let failed = start.start("first").await;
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
    assert_eq!(session_id, failed);
    assert!(reason.contains("x7c1/delta"), "{reason}");
    assert!(
        reason.contains("could not resolve host github.com"),
        "{reason}"
    );
    let session = start.ix.store().session(&failed).await.unwrap().unwrap();
    assert_eq!(session.status, SessionStatus::Failed);
    assert_eq!(session.failure_reason.as_deref(), Some(reason.as_str()));
    let sends = start.ix.store().open_sends(&failed).await.unwrap();
    assert_eq!(sends.len(), 1, "the send stays with the failed session");
    assert_eq!(sends[0].status, SendStatus::Queued);
    assert!(!start.temp_path().exists());

    // The retry: the same start again, now that the network is back.
    start.gh.succeed_clones();
    let retried = start.start("first").await;
    start.wait_until_pending(&retried).await;

    assert_eq!(start.gh.clone_calls().len(), 2, "the retry cloned again");
    assert_eq!(start.status(&retried).await, SessionStatus::Spawning);
    assert_eq!(start.status(&failed).await, SessionStatus::Failed);
}
