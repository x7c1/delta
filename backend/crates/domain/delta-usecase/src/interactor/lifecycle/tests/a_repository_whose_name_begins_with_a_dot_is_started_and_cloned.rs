//! A session started from a repository whose name begins with a dot (an
//! organization's `.github`) is accepted, and its clone is assembled beside its
//! destination in Delta's home under a marker no GitHub name can take, then
//! moved into place.

use delta_model::SessionStatus;

use super::repository_start_support::*;
use crate::interactor::testing::*;
use crate::ports::WorktreeStartPoint;
use crate::{AgentProvider, RepositoryRef, SendTarget, WorktreeSpec};

#[tokio::test]
async fn a_repository_whose_name_begins_with_a_dot_is_started_and_cloned() {
    let start = RepositoryStart::new(FakeGhCli::blocking_clone());
    let target = SendTarget::NewSessionFromRepository {
        repository: RepositoryRef {
            owner: "x7c1".to_owned(),
            name: ".github".to_owned(),
        },
        launch_option_ids: Vec::new(),
        worktree: WorktreeSpec::new(WorktreeStartPoint::Head),
        provider: AgentProvider::Claude,
        pull_request_number: None,
        trust_confirmed: true,
    };

    let (send, _) = start
        .ix
        .enqueue_send(target, "hello", None)
        .await
        .expect("a repository named `.github` is accepted");
    let id = send.session_id;
    assert_eq!(start.status(&id).await, SessionStatus::Preparing);

    wait_until(|| start.gh.clone_calls().len() == 1).await;
    let calls = start.gh.clone_calls();
    assert_eq!(
        (calls[0].owner.as_str(), calls[0].name.as_str()),
        ("x7c1", ".github")
    );
    let repos = start.home.path().join("repos/x7c1");
    assert_eq!(
        calls[0].destination,
        repos.join(".delta-clone+.github").to_str().unwrap(),
        "the clone in progress is told apart from a finished `.github`"
    );

    start.gh.release_clone();
    let clone = repos.join(".github");
    wait_until(|| clone.join(CLONE_MARKER).exists()).await;
    assert!(
        !repos.join(".delta-clone+.github").exists(),
        "the temporary directory was moved into place"
    );
}
