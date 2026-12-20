use std::sync::Arc;

use delta_model::{SessionId, SessionStatus};

use crate::interactor::testing::*;
use crate::ports::SessionEvent;
use crate::SendTarget;

/// A fresh launch whose credentials file cannot be written fails the way a
/// failed settings write does: a `spawn_failed` naming the error and its
/// cause, the eager row marked failed, and no pane.
#[tokio::test]
async fn a_failed_board_credential_fails_a_fresh_launch_without_a_pane() {
    let issuer = Arc::new(FakeBoardCredentialIssuer::failing());
    let (ix, mut sink) = interactor_with_event_sink();
    let ix = ix.with_board_credential_issuer(issuer.clone());

    let (send, _) = ix
        .enqueue_send(
            SendTarget::NewSession {
                pull_request_number: None,
                provider: crate::AgentProvider::Claude,
                workdir: TEST_WORKDIR.to_owned(),
                launch_option_ids: vec![],
                worktree: None,
            },
            "hello",
            None,
        )
        .await
        .unwrap();
    ix.await_launch().await;

    assert_eq!(issuer.issued().len(), 1, "the credential was asked for");
    assert!(
        ix.tmux_fake().created.lock().unwrap().is_empty(),
        "no pane is created without a credential"
    );
    let event = sink.try_recv().expect("a spawn failure was broadcast");
    let SessionEvent::SpawnFailed { reason, .. } = event else {
        panic!("expected SpawnFailed, got {event:?}");
    };
    let reason = reason.expect("the failure carries a reason");
    assert!(
        reason.contains("could not issue the board credential of session"),
        "the reason names the error, got {reason:?}"
    );
    assert_eq!(
        reason
            .matches("the credentials file could not be written")
            .count(),
        1,
        "the reason names the error's cause once, got {reason:?}"
    );
    let row = ix.store().session(&send.session_id).await.unwrap().unwrap();
    assert_eq!(row.status, SessionStatus::Failed);
}

/// A resume whose credentials file cannot be written is refused with that
/// error, and no pane is created.
#[tokio::test]
async fn a_failed_board_credential_fails_a_resume_without_a_pane() {
    let issuer = Arc::new(FakeBoardCredentialIssuer::failing());
    let ix = interactor().with_board_credential_issuer(issuer.clone());
    ix.on_user_prompt_submit(submit_in(
        "sess-R",
        "/elsewhere/t.jsonl",
        "/elsewhere",
        "seed",
    ))
    .await
    .unwrap();
    let id = SessionId::from("sess-R");

    let err = ix.open_session(&id).await.unwrap_err();

    assert!(
        matches!(err, crate::Error::BoardCredential { .. }),
        "unexpected error: {err:?}"
    );
    assert_eq!(issuer.issued().len(), 1, "the credential was asked for");
    assert!(
        ix.tmux_fake().created.lock().unwrap().is_empty(),
        "no pane is created without a credential"
    );
    assert!(
        ix.bound_pane(&id).await.is_none(),
        "the session stays closed"
    );
}
