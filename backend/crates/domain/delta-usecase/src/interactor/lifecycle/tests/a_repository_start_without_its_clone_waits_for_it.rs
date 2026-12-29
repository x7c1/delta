//! A session started from `owner/repo` with no clone in Delta's home is
//! created at once, preparing; the clone starts, a second session for the same
//! repository joins it, and both launch in worktrees off the clone once it is
//! there.

use delta_model::{SendStatus, SessionStatus};

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::SessionEvent;

#[tokio::test]
async fn a_repository_start_without_its_clone_waits_for_it_and_a_second_session_joins() {
    let mut start = RepositoryStart::new(FakeGhCli::blocking_clone());

    let first = start.start("first").await;
    wait_until(|| start.gh.clone_calls().len() == 1).await;
    let second = start.start("second").await;

    for id in [&first, &second] {
        assert_eq!(start.status(id).await, SessionStatus::Preparing);
        assert!(
            start
                .ix
                .with_runtime(id, |state| state.is_preparing())
                .await
        );
        let sends = start.ix.store().open_sends(id).await.unwrap();
        assert_eq!(sends.len(), 1, "the first send is recorded at once");
        assert_eq!(sends[0].status, SendStatus::Queued);
    }
    let calls = start.gh.clone_calls();
    assert_eq!(
        calls.len(),
        1,
        "the second session joined the running clone"
    );
    assert_eq!(
        calls[0].destination,
        start.temp_path().to_str().unwrap(),
        "the clone is assembled beside its destination in Delta's home"
    );

    // The clone's progress reaches the waiting session on its live channel.
    let progress = tokio::time::timeout(std::time::Duration::from_secs(5), start.events.recv())
        .await
        .unwrap()
        .unwrap();
    assert!(
        matches!(
            &progress,
            SessionEvent::PreparationProgress { session_id, phase, percent: Some(50), .. }
                if session_id == &first && phase == "Receiving objects"
        ),
        "got {progress:?}"
    );

    start.gh.release_clone();
    start.wait_until_pending(&first).await;
    start.wait_until_pending(&second).await;

    assert!(
        std::path::Path::new(&start.clone_path())
            .join(CLONE_MARKER)
            .exists(),
        "the clone is in place"
    );
    for id in [&first, &second] {
        assert_eq!(start.status(id).await, SessionStatus::Spawning);
        let session = start.ix.store().session(id).await.unwrap().unwrap();
        assert!(
            session.cwd.ends_with(id.as_str()),
            "the session launches in its own worktree, got {}",
            session.cwd
        );
    }
    assert_eq!(
        start.ix.git_worktree_fake().created.lock().unwrap().len(),
        2,
        "each session cut its own worktree off the clone"
    );
}
