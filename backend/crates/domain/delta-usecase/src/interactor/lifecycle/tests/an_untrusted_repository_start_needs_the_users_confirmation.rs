//! A session started from a repository Claude Code does not trust is refused
//! without the user's confirmation, creating nothing; with it, the trust is
//! recorded for the path the clone takes before the clone runs, and the
//! session goes on.

use delta_model::SessionStatus;

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::WorktreeStartPoint;
use crate::{AgentProvider, Error, SendTarget};

#[tokio::test]
async fn an_untrusted_repository_start_without_confirmation_is_refused_creating_nothing() {
    let start = RepositoryStart::with_git(FakeGhCli::cloning(), |git, clone| {
        git.with_untrusted_repo(clone)
    });

    let err = start
        .start_from(WorktreeStartPoint::Head, false)
        .await
        .expect_err("an untrusted repository is refused");

    assert!(
        matches!(&err, Error::RepositoryNeedsTrust(slug) if slug == "x7c1/delta"),
        "got {err:?}"
    );
    assert!(start.gh.clone_calls().is_empty(), "nothing is cloned");
    assert!(
        start.ix.store().all_sessions().is_empty(),
        "no session is created"
    );
    assert!(
        start
            .ix
            .git_worktree_fake()
            .recorded_trust
            .lock()
            .unwrap()
            .is_empty(),
        "no trust is recorded"
    );
}

#[tokio::test]
async fn a_confirmed_start_records_the_trust_before_the_clone_and_launches() {
    let start = RepositoryStart::with_git(FakeGhCli::blocking_clone(), |git, clone| {
        git.with_untrusted_repo(clone)
    });
    let canonical = FakeWorkspace::canonical(&start.clone_path());

    let id = start
        .start_from(WorktreeStartPoint::Head, true)
        .await
        .expect("a confirmed start is accepted");

    // Recorded by the time the clone is running, under the path the launch
    // reads trust under once the clone is there.
    wait_until(|| start.gh.clone_calls().len() == 1).await;
    assert_eq!(start.status(&id).await, SessionStatus::Preparing);
    assert_eq!(
        *start.ix.git_worktree_fake().recorded_trust.lock().unwrap(),
        vec![canonical.clone()]
    );

    start.gh.release_clone();
    start.wait_until_pending(&id).await;
    let created = start.ix.git_worktree_fake().created.lock().unwrap().clone();
    assert_eq!(created.len(), 1);
    assert!(
        start
            .ix
            .git_worktree_fake()
            .trusted
            .lock()
            .unwrap()
            .contains(&created[0].worktree_path),
        "the worktree of the trusted repository is pre-accepted"
    );
}

#[tokio::test]
async fn a_confirmed_start_with_the_clone_there_records_the_trust_and_launches() {
    let start = RepositoryStart::with_git(FakeGhCli::cloning(), |git, clone| {
        git.with_untrusted_repo(clone)
    });
    start.make_clone();

    let id = start
        .start_from(WorktreeStartPoint::Head, true)
        .await
        .expect("a confirmed start is accepted");

    assert_eq!(
        *start.ix.git_worktree_fake().recorded_trust.lock().unwrap(),
        vec![FakeWorkspace::canonical(&start.clone_path())]
    );
    start.wait_until_pending(&id).await;
}

#[tokio::test]
async fn a_codex_start_from_an_untrusted_repository_needs_no_confirmation_and_records_none() {
    let start = RepositoryStart::with_git(FakeGhCli::cloning(), |git, clone| {
        git.with_untrusted_repo(clone)
    })
    .with_codex();
    start.make_clone();
    let mut target = from_repository();
    if let SendTarget::NewSessionFromRepository { provider, .. } = &mut target {
        *provider = AgentProvider::Codex;
    }

    start
        .ix
        .enqueue_send(target, "hello", None)
        .await
        .expect("a Codex start asks nothing about Claude Code's trust");

    assert!(
        start
            .ix
            .git_worktree_fake()
            .recorded_trust
            .lock()
            .unwrap()
            .is_empty(),
        "Claude Code's trust is left alone"
    );
}
