//! Before Delta clones a repository, the launch-trust check for it answers
//! whether the repository is trusted, with nothing to diff; a trusted one
//! needs nothing confirmed for its default branch. Nothing is created.

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::WorktreeStartPoint;
use crate::{AgentProvider, RepositoryRef};

fn delta() -> RepositoryRef {
    RepositoryRef {
        owner: "x7c1".to_owned(),
        name: "delta".to_owned(),
    }
}

#[tokio::test]
async fn an_untrusted_repository_not_cloned_yet_needs_trust_without_a_diff() {
    let start = RepositoryStart::with_git(FakeGhCli::cloning(), |git, clone| {
        git.with_untrusted_repo(clone)
    });

    let check = start
        .ix
        .check_repository_launch_trust(&delta(), &WorktreeStartPoint::Head, AgentProvider::Claude)
        .await
        .unwrap();

    assert!(check.needs_confirmation());
    assert!(check.repository_untrusted);
    assert_eq!(check.commit, None, "there is no clone to name a commit of");
    assert!(
        check.agent_config_changes.is_empty(),
        "nothing local to diff"
    );
    assert!(start.gh.clone_calls().is_empty(), "nothing is cloned");
    assert!(start
        .ix
        .git_worktree_fake()
        .recorded_trust
        .lock()
        .unwrap()
        .is_empty());
    assert!(
        start.ix.store().all_sessions().is_empty(),
        "nothing is created"
    );
}

#[tokio::test]
async fn a_trusted_repository_needs_nothing_confirmed_for_its_default_branch() {
    let start = RepositoryStart::new(FakeGhCli::cloning());

    for start_point in [
        WorktreeStartPoint::Head,
        WorktreeStartPoint::RemoteBranch("main".to_owned()),
    ] {
        let check = start
            .ix
            .check_repository_launch_trust(&delta(), &start_point, AgentProvider::Claude)
            .await
            .unwrap();
        assert!(!check.needs_confirmation(), "{start_point:?}: {check:?}");
    }
}

#[tokio::test]
async fn a_codex_session_never_needs_the_repository_trusted() {
    let start = RepositoryStart::with_git(FakeGhCli::cloning(), |git, clone| {
        git.with_untrusted_repo(clone)
    })
    .with_codex();

    let check = start
        .ix
        .check_repository_launch_trust(&delta(), &WorktreeStartPoint::Head, AgentProvider::Codex)
        .await
        .unwrap();

    assert!(!check.needs_confirmation(), "{check:?}");
    assert!(!check.repository_untrusted);
}
