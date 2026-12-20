use std::sync::Arc;

use crate::interactor::testing::*;
use crate::SendTarget;

/// A fresh Claude launch asks the board credential port for the session's
/// credential, for its launch directory, and starts the pane with it: the
/// credentials variable set in the pane's environment (`env VAR=<file>`) and
/// the board plugin loaded with `--plugin-dir`, next to `--settings`. The
/// pane's argv can only name the file the port returned, so the port was asked
/// before the pane started.
#[tokio::test]
async fn a_fresh_launch_carries_the_board_credential() {
    let issuer = Arc::new(FakeBoardCredentialIssuer::default());
    let ix = interactor().with_board_credential_issuer(issuer.clone());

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
    let session = send.session_id.as_str().to_owned();

    let created = ix.tmux_fake().created.lock().unwrap().clone();
    assert_eq!(created.len(), 1, "one pane");
    assert_eq!(
        issuer.issued(),
        vec![IssuedCredential {
            session: session.clone(),
            pane_token: created[0].name.clone(),
            workdir: FakeWorkspace::canonical(TEST_WORKDIR),
        }],
        "one credential, for the session, its pane's launch and its launch directory"
    );
    assert_eq!(
        created[0].command,
        vec![
            "env".to_owned(),
            FakeBoardCredentialIssuer::assignment(&session),
            "claude".to_owned(),
            "--settings".to_owned(),
            TEST_SETTINGS_PATH.to_owned(),
            "--plugin-dir".to_owned(),
            FAKE_BOARD_PLUGIN_DIR.to_owned(),
            "--session-id".to_owned(),
            session.clone(),
            "--".to_owned(),
            "hello".to_owned(),
        ],
    );
}
