//! A session started from `owner/repo` whose clone is already in Delta's home
//! launches in a worktree off it at once, as a `workdir` send would.

use delta_model::SessionStatus;

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::WorktreeStartPoint;

#[tokio::test]
async fn a_repository_start_with_its_clone_in_the_home_launches_a_worktree_off_it() {
    let start = RepositoryStart::new(FakeGhCli::cloning());
    start.make_clone();

    let id = start.start("hello").await;

    assert_eq!(
        start.status(&id).await,
        SessionStatus::Spawning,
        "there is nothing to wait for, so the session never prepares"
    );
    assert!(
        start.gh.clone_calls().is_empty(),
        "nothing is cloned when the clone is there"
    );
    start.wait_until_pending(&id).await;
    let canonical = FakeWorkspace::canonical(&start.clone_path());
    let created = start.ix.git_worktree_fake().created.lock().unwrap().clone();
    assert_eq!(created.len(), 1, "one worktree, cut from the clone");
    assert_eq!(created[0].repo_root, canonical);
    assert_eq!(created[0].start_point, WorktreeStartPoint::Head);
    let session = start.ix.store().session(&id).await.unwrap().unwrap();
    assert_eq!(session.cwd, created[0].worktree_path);
    assert_eq!(
        session.requested_workdir.as_deref(),
        Some(canonical.as_str())
    );
    assert_eq!(
        session.repository_display_name.as_deref(),
        Some("x7c1/delta")
    );
}
