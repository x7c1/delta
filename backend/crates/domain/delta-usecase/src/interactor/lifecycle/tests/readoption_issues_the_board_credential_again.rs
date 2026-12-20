//! A Claude pane that outlived the server which launched it lost its board
//! credential with that server, so adopting it issues the credential again —
//! for the session and its working directory — whichever path adopts it. Only
//! sessions Delta gives a credential at launch get one, and a credential that
//! cannot be issued leaves the adoption standing.

use std::sync::Arc;

use delta_model::{AgentProvider, SessionId};

use crate::interactor::testing::*;
use crate::ports::RememberedPane;
use crate::HookEndpointChange;

use super::readoption_support::{left_behind, pane_for, survives, SURVIVING_TOKEN};

/// The one credential a re-adoption of `sess-A` (left behind in `/work`)
/// should ask for: for the surviving pane's launch.
fn issued_for_sess_a() -> Vec<IssuedCredential> {
    vec![IssuedCredential {
        session: "sess-A".to_owned(),
        pane_token: SURVIVING_TOKEN.to_owned(),
        workdir: "/work".to_owned(),
    }]
}

#[tokio::test]
async fn boot_issues_a_readopted_claude_session_its_board_credential() {
    let issuer = Arc::new(FakeBoardCredentialIssuer::default());
    let ix = interactor().with_board_credential_issuer(issuer.clone());
    left_behind(&ix, "sess-A", SURVIVING_TOKEN).await;
    survives(&ix, SURVIVING_TOKEN);

    let summary = ix
        .readopt_surviving_sessions(HookEndpointChange::Unchanged)
        .await
        .unwrap();

    assert_eq!(summary.adopted, 1);
    assert_eq!(issuer.issued(), issued_for_sess_a());
    assert!(
        ix.tmux_fake().created.lock().unwrap().is_empty(),
        "issued without launching anything"
    );
}

#[tokio::test]
async fn the_send_backstop_issues_an_adopted_claude_session_its_board_credential() {
    let issuer = Arc::new(FakeBoardCredentialIssuer::default());
    let ix = interactor().with_board_credential_issuer(issuer.clone());
    let id = left_behind(&ix, "sess-A", SURVIVING_TOKEN).await;
    survives(&ix, SURVIVING_TOKEN);
    let main = ix.store().main_thread_id(&id).await.unwrap();

    ix.enqueue_send(to(main), "hello again", None)
        .await
        .unwrap();

    assert_eq!(ix.bound_pane(&id).await, Some(pane_for(SURVIVING_TOKEN)));
    assert_eq!(issuer.issued(), issued_for_sess_a());
}

#[tokio::test]
async fn a_readopted_session_of_another_provider_is_issued_no_board_credential() {
    let issuer = Arc::new(FakeBoardCredentialIssuer::default());
    let ix = interactor().with_board_credential_issuer(issuer.clone());
    let id = SessionId::from("sess-codex");
    ix.store()
        .insert_spawning_session(crate::SpawningSession {
            provider: AgentProvider::Codex,
            ..spawning_session(&id, "/work")
        })
        .await
        .unwrap();
    ix.store()
        .remember_pane(
            &id,
            &RememberedPane {
                tmux_session: SURVIVING_TOKEN.into(),
                pane: pane_for(SURVIVING_TOKEN),
                hooks_unreachable: false,
            },
        )
        .await
        .unwrap();
    survives(&ix, SURVIVING_TOKEN);

    let summary = ix
        .readopt_surviving_sessions(HookEndpointChange::Unchanged)
        .await
        .unwrap();

    assert_eq!(summary.adopted, 1, "the pane was adopted");
    assert!(
        issuer.issued().is_empty(),
        "but a session Delta launches without a credential is not issued one"
    );
}

#[tokio::test]
async fn a_credential_that_cannot_be_issued_leaves_the_session_adopted() {
    let issuer = Arc::new(FakeBoardCredentialIssuer::failing());
    let ix = interactor().with_board_credential_issuer(issuer.clone());
    let id = left_behind(&ix, "sess-A", SURVIVING_TOKEN).await;
    survives(&ix, SURVIVING_TOKEN);

    let summary = ix
        .readopt_surviving_sessions(HookEndpointChange::Unchanged)
        .await
        .expect("an issue failure is not the adoption's error");

    assert_eq!(issuer.issued(), issued_for_sess_a(), "it was asked for");
    assert_eq!(summary.adopted, 1);
    assert_eq!(ix.bound_pane(&id).await, Some(pane_for(SURVIVING_TOKEN)));
    assert!(ix.is_session_open(&id).await);
}
