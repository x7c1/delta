use std::sync::Arc;

use delta_model::SessionId;

use crate::interactor::testing::*;

/// A resume asks the board credential port for the session's credential again
/// — the server mints a new token, so the one its last life held stops
/// working — and starts the resumed pane with it, exactly as a fresh launch
/// does.
#[tokio::test]
async fn a_resume_carries_a_fresh_board_credential() {
    let issuer = Arc::new(FakeBoardCredentialIssuer::default());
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

    ix.open_session(&id).await.unwrap();

    let created = ix.tmux_fake().created.lock().unwrap().clone();
    assert_eq!(created.len(), 1, "one resumed pane");
    assert_eq!(
        issuer.issued(),
        vec![IssuedCredential {
            session: "sess-R".to_owned(),
            pane_token: created[0].name.clone(),
            workdir: "/elsewhere".to_owned(),
        }],
        "one credential, for the session, the resumed pane's launch and its stored cwd"
    );
    assert_eq!(
        created[0].command,
        vec![
            "env".to_owned(),
            FakeBoardCredentialIssuer::assignment("sess-R"),
            "claude".to_owned(),
            "--settings".to_owned(),
            TEST_SETTINGS_PATH.to_owned(),
            "--plugin-dir".to_owned(),
            FAKE_BOARD_PLUGIN_DIR.to_owned(),
            "--resume".to_owned(),
            "sess-R".to_owned(),
        ],
    );
}
