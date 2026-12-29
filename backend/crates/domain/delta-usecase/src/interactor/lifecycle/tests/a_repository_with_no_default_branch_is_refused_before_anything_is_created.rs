//! A repository with no commit gives no worktree, so a session started from it
//! is refused with its own error before anything is created — whether Delta's
//! clone of it is there (git answers) or not (GitHub does).

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::Error;

#[tokio::test]
async fn a_repository_github_reports_without_a_default_branch_is_refused() {
    let start = RepositoryStart::new(FakeGhCli::cloning().with_default_branch(Ok(None)));

    let err = start
        .ix
        .enqueue_send(from_repository(), "hello", None)
        .await
        .expect_err("an empty repository is refused");

    assert!(
        matches!(&err, Error::RepositoryHasNoDefaultBranch(slug) if slug == "x7c1/delta"),
        "got {err:?}"
    );
    assert!(start.gh.clone_calls().is_empty(), "nothing is cloned");
    assert!(
        start.ix.store().all_sessions().is_empty(),
        "no session is created"
    );
}

#[tokio::test]
async fn a_clone_in_the_home_without_a_default_branch_is_refused() {
    let start = RepositoryStart::new(FakeGhCli::cloning());
    start.make_clone();
    *start.ix.git_worktree_fake().default_branch.lock().unwrap() = None;

    let err = start
        .ix
        .enqueue_send(from_repository(), "hello", None)
        .await
        .expect_err("an empty clone is refused");

    assert!(
        matches!(&err, Error::RepositoryHasNoDefaultBranch(_)),
        "got {err:?}"
    );
    assert!(
        start.ix.store().all_sessions().is_empty(),
        "no session is created"
    );
    assert!(start.ix.tmux_fake().created.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_github_that_cannot_answer_does_not_refuse_the_start() {
    let start = RepositoryStart::new(
        FakeGhCli::blocking_clone().with_default_branch(Err("no network".to_owned())),
    );

    start.start("hello").await;

    wait_until(|| start.gh.clone_calls().len() == 1).await;
}
