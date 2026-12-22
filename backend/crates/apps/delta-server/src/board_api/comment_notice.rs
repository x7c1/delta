//! Telling the agent that a person commented on a board.
//!
//! A comment is written to get an answer, so when a person starts a thread
//! or replies through the browser, the session the comment was written from
//! is sent a one-line prompt naming the board, through the same send queue
//! the composer's sends take: it waits while the agent is in a turn, and
//! resumes a closed session. The prompt does not carry the comment: the agent
//! reads the threads, so the transcript does not pile up comment bodies.
//! While one such prompt still waits in the queue, untyped, no second one is
//! added, so the comments written during one turn are announced once.

use delta_usecase::{SessionEvent, SessionId, ThreadStore};
use delta_wire::board_api::WireAgentNotice;

use crate::state::AppState;

/// Send `session` the prompt that the board at `path` has new comments,
/// answering whether it was sent.
///
/// A send that cannot be made — the session cannot be resumed, or its agent
/// cannot reach Delta — is logged and answered with its reason; the comment
/// it announces is already kept.
pub(super) async fn tell_the_agent(
    state: &AppState,
    session: &SessionId,
    path: &str,
) -> WireAgentNotice {
    match enqueue_notice(state, session, &notice_text(path)).await {
        Ok(Some(events)) => {
            // The enqueue may have dispatched an earlier queued send; the
            // browser hears of it as it does after a composer send.
            state.broadcast(events);
            WireAgentNotice::Sent
        }
        Ok(None) => WireAgentNotice::AlreadyWaiting,
        Err(err) => {
            let reason = delta_usecase::with_causes(&err);
            tracing::warn!(
                session_id = %session,
                path,
                error = %reason,
                "could not tell the agent of a person's comment on a board"
            );
            WireAgentNotice::NotSent { reason }
        }
    }
}

/// The prompt announcing new comments on the board at `path`.
///
/// The tag around it says that Delta wrote it, not the person: the browser
/// shows a message that starts with the tag as Delta's notice (see
/// `boardNotice.ts` in the web app).
fn notice_text(path: &str) -> String {
    format!(
        "<delta-board-notice>New comments on the board {path}. Read them with \
         `delta-board comments {path}` and reply in their threads, not in this \
         conversation.</delta-board-notice>"
    )
}

/// Enqueue `text` to the main thread of `session` unless it already waits
/// there: the events the enqueue produced, or `None` when it was waiting.
async fn enqueue_notice(
    state: &AppState,
    session: &SessionId,
    text: &str,
) -> delta_usecase::Result<Option<Vec<SessionEvent>>> {
    let interactor = state.interactor();
    let main = interactor.store().main_thread_id(session).await?;
    let sent = interactor.enqueue_send_unless_waiting(main, text).await?;
    Ok(sent.map(|(_, events)| events))
}

#[cfg(test)]
mod tests {
    use super::notice_text;

    #[test]
    fn the_notice_names_the_board_and_how_to_read_its_comments() {
        assert_eq!(
            notice_text("docs/orders.board.json"),
            "<delta-board-notice>New comments on the board docs/orders.board.json. Read them \
             with `delta-board comments docs/orders.board.json` and reply in their threads, \
             not in this conversation.</delta-board-notice>"
        );
    }
}
