//! A session a previous process left waiting for a clone is failed at boot
//! with a reason saying preparation was interrupted, keeping its sends, and no
//! clone starts by itself.

use delta_model::{SessionId, SessionStatus};

use crate::interactor::lifecycle::PREPARATION_INTERRUPTED;
use crate::interactor::testing::*;
use crate::ports::PreparingSession;
use crate::RepositoryRef;

#[tokio::test]
async fn a_session_found_preparing_at_startup_fails_with_the_interrupted_reason() {
    let gh = std::sync::Arc::new(FakeGhCli::cloning());
    let ix = interactor_with_git_and_gh(FakeGitWorktree::default(), std::sync::Arc::clone(&gh));
    // The row as the previous process left it: preparing, with its first send.
    let id = SessionId::from("prepared-before-the-restart");
    let repository = RepositoryRef {
        owner: "x7c1".to_owned(),
        name: "delta".to_owned(),
    };
    let (_, main) = ix
        .store()
        .insert_preparing_session(PreparingSession {
            id: &id,
            clone_path: "/home/delta/repos/x7c1/delta",
            repository: &repository,
            provider: crate::AgentProvider::Claude,
            pull_request_number: None,
        })
        .await
        .unwrap();
    ix.store()
        .enqueue_queued_send(&id, main, None, "first", None)
        .await
        .unwrap();

    let failed = ix.fail_interrupted_preparations().await.unwrap();

    assert_eq!(failed, vec![id.clone()]);
    let session = ix.store().session(&id).await.unwrap().unwrap();
    assert_eq!(session.status, SessionStatus::Failed);
    assert_eq!(
        session.failure_reason.as_deref(),
        Some(PREPARATION_INTERRUPTED)
    );
    assert_eq!(ix.store().open_sends(&id).await.unwrap().len(), 1);
    assert!(gh.clone_calls().is_empty(), "no clone starts by itself");
}
