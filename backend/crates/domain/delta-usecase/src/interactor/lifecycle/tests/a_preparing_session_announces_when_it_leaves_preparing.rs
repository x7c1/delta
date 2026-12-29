//! A session waiting for its repository's clone announces the moment it
//! leaves `preparing` — its clone is in place and its launch was written —
//! so a page stops showing the clone's progress without waiting for the
//! launch's next lifecycle event. A preparation that fails announces no such
//! thing: it ends with `spawn_failed`.

use delta_model::SessionStatus;

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::SessionEvent;

#[tokio::test]
async fn a_preparing_session_announces_when_it_leaves_preparing() {
    let mut start = RepositoryStart::new(FakeGhCli::blocking_clone());
    let id = start.start("first").await;
    wait_until(|| start.gh.clone_calls().len() == 1).await;
    assert_eq!(start.status(&id).await, SessionStatus::Preparing);

    start.gh.release_clone();
    start
        .next_event(|event| match event {
            SessionEvent::PreparationFinished { session_id } if session_id == &id => Some(()),
            _ => None,
        })
        .await;

    // Announced once the row reads `spawning`, never before.
    assert_eq!(start.status(&id).await, SessionStatus::Spawning);
}

#[tokio::test]
async fn a_failed_preparation_announces_no_finish() {
    let mut start = RepositoryStart::new(FakeGhCli::failing_clone("no network"));
    let id = start.start("first").await;

    let mut seen = Vec::new();
    start
        .next_event(|event| {
            seen.push(event.clone());
            matches!(event, SessionEvent::SpawnFailed { session_id, .. } if session_id == &id)
                .then_some(())
        })
        .await;

    assert!(
        !seen
            .iter()
            .any(|event| matches!(event, SessionEvent::PreparationFinished { .. })),
        "got {seen:?}"
    );
}
