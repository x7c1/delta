use delta_model::{SendStatus, SessionId};

use crate::interactor::testing::*;
use crate::ports::StopHook;

const NOTICE: &str = "New comments on the board a.board.json.";

/// A send enqueued "unless waiting" is not added while one with the same text
/// is still queued for the session, and is added again once that one was
/// typed: comments written during one turn are announced once.
#[tokio::test]
async fn a_notice_waiting_in_the_queue_is_not_added_again() {
    let ix = interactor();
    let session = SessionId::from("sess-1");
    ix.seed_session().await;
    let main = ix.store().main_thread_id(&session).await.unwrap();

    // A turn is running.
    ix.enqueue_send(to(main), "first", None).await.unwrap();
    ix.transcript_fake().push(user_line("u-first", "first"));
    ix.on_user_prompt_submit(submit("first")).await.unwrap();

    let (notice, _) = ix
        .enqueue_send_unless_waiting(main, NOTICE)
        .await
        .unwrap()
        .expect("the first notice is enqueued");
    assert_eq!(notice.status, SendStatus::Queued, "it waits for the turn");
    assert!(
        ix.enqueue_send_unless_waiting(main, NOTICE)
            .await
            .unwrap()
            .is_none(),
        "a second notice while the first waits adds nothing"
    );
    // A different text is not deduplicated.
    ix.enqueue_send_unless_waiting(main, "something else")
        .await
        .unwrap()
        .expect("another text is enqueued");
    let notices = |sends: Vec<delta_model::Send>| {
        sends.into_iter().filter(|send| send.text == NOTICE).count()
    };
    assert_eq!(notices(ix.store().open_sends(&session).await.unwrap()), 1);

    // The turn ends: the waiting notice is typed.
    ix.on_stop(StopHook {
        session_id: session.clone(),
        stop_reason: None,
    })
    .await
    .unwrap();
    assert!(ix
        .tmux_fake()
        .sent
        .lock()
        .unwrap()
        .iter()
        .any(|(_, text)| text == NOTICE));

    // Once typed, a new notice is added again.
    let (again, _) = ix
        .enqueue_send_unless_waiting(main, NOTICE)
        .await
        .unwrap()
        .expect("a notice after the earlier one was typed is enqueued");
    assert_ne!(again.id, notice.id);
    assert_eq!(notices(ix.store().open_sends(&session).await.unwrap()), 2);
}

/// A held send with the same text — parked by the echo deadline, or restored
/// at boot — does not count as waiting: it is typed only if the user releases
/// it, so the notice is added rather than left to it.
#[tokio::test]
async fn a_held_send_with_the_same_text_does_not_stop_the_notice() {
    let ix = interactor();
    let session = SessionId::from("sess-1");
    ix.seed_session().await;
    let main = ix.store().main_thread_id(&session).await.unwrap();

    let parked = ix
        .store()
        .enqueue_send(&session, main, None, NOTICE, None)
        .await
        .unwrap();
    assert!(ix.store().hold_send_for_release(parked.id).await.unwrap());

    let (notice, _) = ix
        .enqueue_send_unless_waiting(main, NOTICE)
        .await
        .unwrap()
        .expect("a held send does not stop the notice");
    assert_ne!(notice.id, parked.id);
}
