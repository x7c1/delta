use std::time::Instant;

use delta_model::SessionId;

use crate::interactor::session_actor::runtime::RESUME_DISPATCH_SETTLE;
use crate::interactor::testing::*;

const NOTICE: &str = "New comments on the board a.board.json.";

/// A send enqueued "unless waiting" to a closed session resumes it, as a plain
/// send does; while the resume holds it, not yet typed, a second one with the
/// same text is not added, and the notice is typed once.
#[tokio::test]
async fn a_notice_to_a_closed_session_resumes_it_once() {
    let ix = interactor();
    ix.on_user_prompt_submit(submit_in(
        "sess-R",
        "/elsewhere/t.jsonl",
        "/elsewhere",
        "seed",
    ))
    .await
    .unwrap();
    let id = SessionId::from("sess-R");
    assert!(ix.bound_pane(&id).await.is_none(), "starts closed");
    let main = ix.store().main_thread_id(&id).await.unwrap();

    ix.enqueue_send_unless_waiting(main, NOTICE)
        .await
        .unwrap()
        .expect("the notice is enqueued");
    assert!(
        ix.tmux_fake()
            .created
            .lock()
            .unwrap()
            .iter()
            .any(|c| c.command.iter().any(|a| a == "--resume")),
        "the notice resumed the closed session"
    );
    assert!(
        ix.enqueue_send_unless_waiting(main, NOTICE)
            .await
            .unwrap()
            .is_none(),
        "the resume still holds the first notice, so none is added"
    );

    ix.on_session_start(session_start("sess-R", "resume"))
        .await
        .unwrap();
    ix.dispatch_ready_resumes(Instant::now() + RESUME_DISPATCH_SETTLE, TICK_BOUND)
        .await;
    let typed = ix
        .tmux_fake()
        .sent
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, text)| text == NOTICE)
        .count();
    assert_eq!(typed, 1, "the notice is typed once");
}
