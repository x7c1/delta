//! A session started from a repository while the clone a closed session waited
//! for is being stopped is not lost: the clone starts afresh for it, and it
//! launches once that clone is there.

use delta_model::SessionStatus;

use super::repository_start_support::*;
use crate::interactor::testing::*;

#[tokio::test]
async fn a_session_started_while_its_clone_is_being_stopped_gets_a_fresh_clone() {
    let start = RepositoryStart::new(FakeGhCli::blocking_clone());
    let leaving = start.start("first").await;
    wait_until(|| start.temp_path().exists()).await;

    // Closing the only waiting session tells the job to stop; the next session
    // claims the same destination before or after the job has cleaned up.
    start.ix.close_session(&leaving).await.unwrap();
    let joining = start.start("second").await;

    wait_until(|| start.gh.clones_stopped() == 1).await;
    wait_until(|| start.gh.clone_calls().len() == 2).await;
    assert_eq!(start.status(&joining).await, SessionStatus::Preparing);

    start.gh.release_clone();
    start.wait_until_pending(&joining).await;
    assert_eq!(start.status(&joining).await, SessionStatus::Spawning);
    assert_eq!(start.status(&leaving).await, SessionStatus::Failed);
    assert_eq!(start.ix.tmux_fake().created.lock().unwrap().len(), 1);
}
