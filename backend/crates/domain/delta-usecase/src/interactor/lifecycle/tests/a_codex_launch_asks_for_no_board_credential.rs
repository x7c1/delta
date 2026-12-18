use std::sync::Arc;

use delta_model::AgentProvider;

use crate::interactor::testing::*;
use crate::SendTarget;

/// An adapter-backed (Codex) launch is unchanged by the board credential: the
/// port is never asked, and the adapter is connected without a pane, so
/// nothing carries `--plugin-dir` or the credentials variable.
#[tokio::test]
async fn a_codex_launch_asks_for_no_board_credential() {
    let issuer = Arc::new(FakeBoardCredentialIssuer::default());
    let factory = FakeAgentFactory::new("thr_fake", Some("turn_fake"));
    let ix = interactor_with_codex_factory(factory).with_board_credential_issuer(issuer.clone());

    ix.enqueue_send(
        SendTarget::NewSession {
            pull_request_number: None,
            provider: AgentProvider::Codex,
            workdir: TEST_WORKDIR.to_owned(),
            launch_option_ids: Vec::new(),
            worktree: None,
        },
        "hello codex",
        None,
    )
    .await
    .unwrap();
    ix.await_launch().await;

    assert!(
        issuer.issued().is_empty(),
        "a Codex launch asks for no board credential"
    );
    assert!(
        ix.tmux_fake().created.lock().unwrap().is_empty(),
        "and starts no pane that could carry one"
    );
}
