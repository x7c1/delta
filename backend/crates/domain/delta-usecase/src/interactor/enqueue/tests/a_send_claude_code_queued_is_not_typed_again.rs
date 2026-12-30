//! A prompt typed while Claude Code is compacting (or running a turn) is not
//! lost: Claude Code queues it, records that in the transcript, and submits it
//! by itself afterwards. Delta used to type it again when the compaction
//! finished, and the second copy — with no send left to claim it — landed on
//! `main` together with the reply, wherever the user had been talking.
//!
//! The record can land a moment after the compaction's signal, so the decision
//! waits [`QUEUED_SEND_RECORD_WAIT`] for it, measured on the clock the
//! echo-deadline sweep is given.

use std::time::{Duration, Instant};

use delta_model::{MessageUuid, Role, Send, SendStatus, SessionId};

use crate::interactor::session_actor::runtime::{ECHO_DEADLINE, QUEUED_SEND_RECORD_WAIT};
use crate::interactor::testing::*;
use crate::ports::{PromptQueueChange, TranscriptMessage};
use crate::turn::TurnState;

const TICK_BOUND: Duration = Duration::from_secs(5);

fn past_deadline(from: Instant) -> Instant {
    from + ECHO_DEADLINE + Duration::from_secs(1)
}

fn typed_prompt_queued() -> PromptQueueChange {
    PromptQueueChange::Enqueued { text: None }
}

/// A send on a branch, typed into the pane and awaiting its echo.
async fn branch_send(ix: &TestInteractor) -> Send {
    let session = SessionId::from("sess-1");
    ix.seed_session().await;
    let main = ix.store().main_thread_id(&session).await.unwrap();
    let (send, _) = ix
        .enqueue_send(
            branch_off(main, &MessageUuid::from("uuid-parent")),
            "the question",
            None,
        )
        .await
        .unwrap();
    assert_eq!(send.status, SendStatus::Dispatched);
    assert_ne!(send.thread_id, main);
    assert_eq!(typed(ix), 1);
    send
}

fn typed(ix: &TestInteractor) -> usize {
    ix.tmux_fake().sent.lock().unwrap().len()
}

fn escapes(ix: &TestInteractor) -> usize {
    ix.tmux_fake().keyed.lock().unwrap().len()
}

/// The queued line is on disk but the background tail has not reached it when
/// the compaction's hook arrives.
#[tokio::test]
async fn a_queued_send_stays_on_its_thread_after_a_compaction() {
    let ix = interactor();
    let send = branch_send(&ix).await;
    ix.transcript_fake()
        .push_prompt_queue(typed_prompt_queued());

    ix.on_session_start(session_start("sess-1", "compact"))
        .await
        .unwrap();
    ix.sweep_after_queued_send_record_wait().await;
    assert_eq!(typed(&ix), 1, "Claude Code holds the prompt already");

    // Claude Code submits it by itself, and answers.
    ix.transcript_fake()
        .push_prompt_queue(PromptQueueChange::Dequeued);
    ix.on_user_prompt_submit(submit("the question"))
        .await
        .unwrap();
    ix.transcript_fake().push(user_line("u-1", "the question"));
    ix.transcript_fake()
        .push(assistant_line("a-1", "the answer"));
    let (batch, _) = ix.poll_transcript(TICK_BOUND).await;
    let threads: Vec<_> = batch.iter().flatten().map(|m| m.thread_id).collect();
    assert_eq!(threads, [send.thread_id, send.thread_id]);
}

/// Claude Code writes the queue record about 0.4 seconds after the keystrokes,
/// so a compaction ending inside that gap signals before the record exists.
/// The decision waits for it: the clock below is the one the sweep is given.
#[tokio::test]
async fn a_queue_record_written_after_the_compaction_ends_is_waited_for() {
    let ix = interactor();
    branch_send(&ix).await;

    ix.on_session_start(session_start("sess-1", "compact"))
        .await
        .unwrap();
    let ended = Instant::now();
    ix.sweep_echo_deadlines(ended, TICK_BOUND).await;
    assert_eq!(typed(&ix), 1, "nothing is decided before the wait is over");

    // The record lands within the wait, before the tail has reached it.
    ix.transcript_fake()
        .push_prompt_queue(typed_prompt_queued());
    ix.sweep_echo_deadlines(ended + QUEUED_SEND_RECORD_WAIT, TICK_BOUND)
        .await;

    assert_eq!(
        typed(&ix),
        1,
        "Claude Code submits the queued prompt itself"
    );
}

/// A prompt the compaction really swallowed leaves no record, and is typed
/// again once the wait for one is over — not before.
#[tokio::test]
async fn a_send_with_no_queue_record_is_typed_again_once_the_wait_ends() {
    let ix = interactor();
    branch_send(&ix).await;

    ix.on_session_start(session_start("sess-1", "compact"))
        .await
        .unwrap();
    let ended = Instant::now();
    ix.sweep_echo_deadlines(ended + QUEUED_SEND_RECORD_WAIT / 2, TICK_BOUND)
        .await;
    assert_eq!(typed(&ix), 1, "still waiting for a record");

    ix.sweep_echo_deadlines(ended + QUEUED_SEND_RECORD_WAIT, TICK_BOUND)
        .await;
    assert_eq!(typed(&ix), 2, "no record came, so the send is typed again");

    // Decided once: later sweeps do not type it a third time.
    ix.sweep_echo_deadlines(ended + 2 * QUEUED_SEND_RECORD_WAIT, TICK_BOUND)
        .await;
    assert_eq!(typed(&ix), 2);
}

/// An echo heard during the wait means the send was delivered after all.
#[tokio::test]
async fn a_send_echoed_during_the_wait_is_not_typed_again() {
    let ix = interactor();
    branch_send(&ix).await;

    ix.on_session_start(session_start("sess-1", "compact"))
        .await
        .unwrap();
    ix.on_user_prompt_submit(submit("the question"))
        .await
        .unwrap();
    ix.sweep_after_queued_send_record_wait().await;

    assert_eq!(typed(&ix), 1);
}

/// The summary line reaches Delta in the same batch as the queue's lines, with
/// the prompt already taken out: still nothing to type again.
#[tokio::test]
async fn a_compaction_ingested_with_the_queue_does_not_retype_the_send() {
    let ix = interactor();
    branch_send(&ix).await;
    let transcript = ix.transcript_fake();
    transcript.push_prompt_queue(typed_prompt_queued());
    transcript.push_prompt_queue(PromptQueueChange::Dequeued);
    transcript.push(TranscriptMessage {
        role: Role::CompactSummary,
        ..user_line("c-1", "This session is being continued")
    });

    ix.poll_transcript(TICK_BOUND).await;

    assert_eq!(typed(&ix), 1);
}

/// What the harness queues for itself says nothing about the send, so the
/// recovery for a prompt that really was swallowed still runs.
#[tokio::test]
async fn a_queued_task_notification_does_not_hold_back_the_recovery() {
    let ix = interactor();
    branch_send(&ix).await;
    ix.transcript_fake()
        .push_prompt_queue(PromptQueueChange::Enqueued {
            text: Some("<task-notification>\n<task-id>a</task-id>".to_owned()),
        });

    ix.on_session_start(session_start("sess-1", "compact"))
        .await
        .unwrap();
    ix.sweep_after_queued_send_record_wait().await;

    assert_eq!(typed(&ix), 2);
}

/// However long the compaction takes, the echo deadline leaves the pane alone:
/// its `Escape` would cancel the compaction.
#[tokio::test]
async fn the_echo_deadline_does_not_run_while_claude_code_holds_the_send() {
    let ix = interactor();
    let send = branch_send(&ix).await;
    ix.transcript_fake()
        .push_prompt_queue(typed_prompt_queued());
    ix.poll_transcript(TICK_BOUND).await;

    ix.sweep_echo_deadlines(past_deadline(Instant::now()), TICK_BOUND)
        .await;

    assert_eq!((typed(&ix), escapes(&ix)), (1, 0));
    assert_eq!(
        ix.live_state_for(&SessionId::from("sess-1")).await.turn,
        TurnState::AwaitingEcho {
            send_id: send.id,
            slash_command: false,
        }
    );
}

/// Once the prompt has left the queue its echo is due, so the deadline counts
/// again — from that moment.
#[tokio::test]
async fn the_echo_deadline_runs_again_once_the_send_leaves_the_queue() {
    for left in [
        PromptQueueChange::Dequeued,
        PromptQueueChange::Removed { text: None },
    ] {
        let ix = interactor();
        branch_send(&ix).await;
        ix.transcript_fake()
            .push_prompt_queue(typed_prompt_queued());
        ix.transcript_fake().push_prompt_queue(left);
        ix.poll_transcript(TICK_BOUND).await;

        ix.sweep_echo_deadlines(Instant::now(), TICK_BOUND).await;
        assert_eq!(typed(&ix), 1);
        ix.sweep_echo_deadlines(past_deadline(Instant::now()), TICK_BOUND)
            .await;
        assert_eq!((typed(&ix), escapes(&ix)), (2, 1));
    }
}
