//! `/compact` sent from Delta is a slash command, but not one whose silence means
//! it has run. Delta used to press `Escape` ten seconds in, which cancelled the
//! compaction — and when the compaction was quicker than that, to type
//! `/compact` a second time, taking it for a prompt the compaction had
//! swallowed.

use std::time::{Duration, Instant};

use delta_model::{PromptId, Role, Send, SendStatus, SessionId};

use crate::interactor::session_actor::runtime::{COMPACT_DEADLINE, SLASH_COMMAND_ECHO_DEADLINE};
use crate::interactor::testing::*;
use crate::ports::TranscriptMessage;
use crate::turn::TurnState;

const TICK_BOUND: Duration = Duration::from_secs(5);

/// `/compact` is running, with a prompt composed meanwhile waiting behind it.
async fn compacting(ix: &TestInteractor) -> (Send, Send) {
    ix.seed_session().await;
    let main = ix
        .store()
        .main_thread_id(&SessionId::from("sess-1"))
        .await
        .unwrap();
    let (compact, _) = ix.enqueue_send(to(main), "/compact", None).await.unwrap();
    let (behind, _) = ix.enqueue_send(to(main), "go on", None).await.unwrap();
    assert_eq!(compact.status, SendStatus::Dispatched);
    assert_eq!(behind.status, SendStatus::Queued);
    (compact, behind)
}

fn typed(ix: &TestInteractor) -> Vec<String> {
    let sent = ix.tmux_fake().sent.lock().unwrap();
    sent.iter().map(|(_, text)| text.clone()).collect()
}

fn escapes(ix: &TestInteractor) -> usize {
    ix.tmux_fake().keyed.lock().unwrap().len()
}

/// The local-command group Claude Code writes when `/compact` ends, however it
/// ends.
fn push_outcome(ix: &TestInteractor) {
    let member = |line: TranscriptMessage| TranscriptMessage {
        prompt_id: Some(PromptId::from("p-compact")),
        ..line
    };
    ix.transcript_fake().push(member(TranscriptMessage {
        role: Role::Meta,
        ..user_line(
            "caveat",
            "<local-command-caveat>The command below was run directly",
        )
    }));
    ix.transcript_fake().push(member(user_line(
        "name",
        "<command-name>/compact</command-name>",
    )));
}

async fn assert_settled(ix: &TestInteractor, compact: &Send) {
    let row = ix.store().send(compact.id).await.unwrap().unwrap();
    assert_eq!(row.status, SendStatus::Matched);
    assert_eq!(
        typed(ix),
        ["/compact", "go on"],
        "typed once, then the next"
    );
    assert_eq!(escapes(ix), 0);
}

#[tokio::test]
async fn the_slash_command_deadline_leaves_a_running_compaction_alone() {
    let ix = interactor();
    let (compact, _) = compacting(&ix).await;

    let later = Instant::now() + SLASH_COMMAND_ECHO_DEADLINE + Duration::from_secs(60);
    ix.sweep_echo_deadlines(later, TICK_BOUND).await;

    assert_eq!(escapes(&ix), 0, "an Escape cancels the compaction");
    assert_eq!(typed(&ix), ["/compact"]);
    assert_eq!(
        ix.live_state_for(&SessionId::from("sess-1")).await.turn,
        TurnState::AwaitingEcho {
            send_id: compact.id,
            slash_command: true,
        }
    );
}

#[tokio::test]
async fn a_finished_compaction_settles_the_send_and_releases_the_queue() {
    let ix = interactor();
    let (compact, _) = compacting(&ix).await;

    ix.on_session_start(session_start("sess-1", "compact"))
        .await
        .unwrap();
    assert_eq!(typed(&ix), ["/compact"], "it just ran");

    ix.transcript_fake().push(TranscriptMessage {
        role: Role::CompactSummary,
        ..user_line("summary", "This session is being continued")
    });
    push_outcome(&ix);
    ix.poll_transcript(TICK_BOUND).await;

    assert_settled(&ix, &compact).await;
}

/// Too little to compact, or cancelled in the pane: no hook and no summary, only
/// the command's own lines.
#[tokio::test]
async fn a_refused_compaction_settles_the_send_too() {
    let ix = interactor();
    let (compact, _) = compacting(&ix).await;

    push_outcome(&ix);
    ix.poll_transcript(TICK_BOUND).await;

    assert_settled(&ix, &compact).await;
}

/// Should no outcome ever come, the session is not held forever.
#[tokio::test]
async fn a_compaction_nothing_is_heard_of_is_given_up_eventually() {
    let ix = interactor();
    compacting(&ix).await;

    let later = Instant::now() + COMPACT_DEADLINE + Duration::from_secs(1);
    ix.sweep_echo_deadlines(later, TICK_BOUND).await;

    assert_eq!(escapes(&ix), 1);
    assert_eq!(typed(&ix), ["/compact", "go on"]);
}
