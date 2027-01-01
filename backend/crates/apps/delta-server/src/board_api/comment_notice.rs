//! Telling the agent that a person commented on a board.
//!
//! A comment is written to get an answer, so when a person starts a discussion
//! or replies through the browser, the session the comment was written from
//! is sent a one-line prompt naming the board, through the same send queue
//! the composer's sends take: it waits while the agent is in a turn, and
//! resumes a closed session. The prompt goes to the conversation thread the
//! browser had open when the comment was sent ([`NoticeThread`]), as a
//! composer send does, or to the session's main thread when the browser named
//! none. The prompt does not carry the comment: the agent reads the
//! discussions, so the transcript does not pile up comment bodies. While one
//! such prompt still waits in the queue, untyped, anywhere in the session, no
//! second one is added — whichever conversation thread the later comment was
//! written from — so the comments written during one turn are announced once,
//! on the thread of the first.
//!
//! A session whose agent has no `delta-board` command (see
//! [`gets_board_command`]), a Codex session, is sent nothing: its agent could
//! not run the command the prompt names. The answer says so instead.

use delta_usecase::{
    gets_board_command, AgentProvider, SessionEvent, SessionId, SessionRecordStore, ThreadId,
    ThreadStore,
};
use delta_wire::board_api::WireAgentNotice;

use crate::state::AppState;

use super::BoardApiError;

/// The conversation thread of a session that the notice of a person's comment
/// goes to: the one the browser named, checked to be the session's before the
/// comment is written, or the session's main thread.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum NoticeThread {
    /// The browser named no conversation thread: the session's main thread.
    Main,
    /// A thread of the session, as the browser named it.
    Named(ThreadId),
}

impl NoticeThread {
    /// The conversation thread `named` by the browser for a comment on
    /// `session`, checked to be one of that session's threads: a thread that
    /// does not exist, or belongs to another session, is refused, so the
    /// comment is not written.
    pub(super) async fn of(
        state: &AppState,
        session: &SessionId,
        named: Option<i64>,
    ) -> Result<Self, BoardApiError> {
        let Some(thread) = named.map(ThreadId) else {
            return Ok(NoticeThread::Main);
        };
        let found = state
            .interactor()
            .store()
            .thread(thread)
            .await
            .map_err(|source| BoardApiError::ConversationThreadLookup { thread, source })?;
        match found {
            Some(found) if &found.session_id == session => Ok(NoticeThread::Named(thread)),
            _ => Err(BoardApiError::UnknownConversationThread {
                session: session.clone(),
                thread,
            }),
        }
    }
}

/// Send `session` the prompt that the board at `path` has new comments, on
/// `thread`, answering whether it was sent.
///
/// A session whose agent cannot read board comments is sent nothing, and the
/// answer names its agent: the expected answer for such a session, not a
/// failure, so nothing is logged. A send that cannot be made — the session
/// cannot be resumed, or its agent cannot reach Delta — is logged and answered
/// with its reason. Either way the comment it announces is already kept.
pub(super) async fn tell_the_agent(
    state: &AppState,
    session: &SessionId,
    thread: NoticeThread,
    path: &str,
) -> WireAgentNotice {
    match notice(state, session, thread, path).await {
        Ok(Notice::Enqueued(events)) => {
            // The enqueue may have dispatched an earlier queued send; the
            // browser hears of it as it does after a composer send.
            state.broadcast(events);
            WireAgentNotice::Sent
        }
        Ok(Notice::AlreadyWaiting) => WireAgentNotice::AlreadyWaiting,
        Ok(Notice::Unreadable(provider)) => WireAgentNotice::NotSent {
            reason: unreadable_reason(provider),
        },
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

/// What came of telling the agent, short of a failure.
enum Notice {
    /// The prompt was enqueued, producing these events.
    Enqueued(Vec<SessionEvent>),
    /// The same prompt already waits, untyped.
    AlreadyWaiting,
    /// The session's agent, of this provider, has no `delta-board` command, so
    /// nothing was enqueued.
    Unreadable(AgentProvider),
}

/// Enqueue the notice for the board at `path` to `thread` of `session`,
/// unless its agent cannot read board comments.
async fn notice(
    state: &AppState,
    session: &SessionId,
    thread: NoticeThread,
    path: &str,
) -> delta_usecase::Result<Notice> {
    // A session that no longer exists is left to the enqueue, which reports it.
    let provider = state
        .interactor()
        .store()
        .session(session)
        .await?
        .map(|found| found.provider);
    if let Some(provider) = provider.filter(|&provider| !gets_board_command(provider)) {
        return Ok(Notice::Unreadable(provider));
    }
    Ok(
        match enqueue_notice(state, session, thread, &notice_text(path)).await? {
            Some(events) => Notice::Enqueued(events),
            None => Notice::AlreadyWaiting,
        },
    )
}

/// Why the agent of a `provider` session was not told of a comment. The
/// browser shows it after "The agent was not notified: ".
fn unreadable_reason(provider: AgentProvider) -> String {
    format!(
        "this session's agent, {}, cannot read board comments",
        agent_name(provider)
    )
}

/// The name a person knows `provider`'s agent by.
fn agent_name(provider: AgentProvider) -> &'static str {
    match provider {
        AgentProvider::Claude => "Claude Code",
        AgentProvider::Codex => "Codex",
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
         `delta-board comments {path}` and reply in their discussions, not in this \
         conversation.</delta-board-notice>"
    )
}

/// Enqueue `text` to `thread` of `session` unless it already waits anywhere
/// in the session: the events the enqueue produced, or `None` when it was
/// waiting.
async fn enqueue_notice(
    state: &AppState,
    session: &SessionId,
    thread: NoticeThread,
    text: &str,
) -> delta_usecase::Result<Option<Vec<SessionEvent>>> {
    let interactor = state.interactor();
    let thread = match thread {
        NoticeThread::Main => interactor.store().main_thread_id(session).await?,
        NoticeThread::Named(thread) => thread,
    };
    let sent = interactor.enqueue_send_unless_waiting(thread, text).await?;
    Ok(sent.map(|(_, events)| events))
}

#[cfg(test)]
mod tests {
    use super::{notice_text, unreadable_reason, AgentProvider};

    #[test]
    fn the_notice_names_the_board_and_how_to_read_its_comments() {
        assert_eq!(
            notice_text("docs/orders.board.json"),
            "<delta-board-notice>New comments on the board docs/orders.board.json. Read them \
             with `delta-board comments docs/orders.board.json` and reply in their discussions, \
             not in this conversation.</delta-board-notice>"
        );
    }

    #[test]
    fn the_reason_names_the_agent_that_cannot_read_comments() {
        assert_eq!(
            unreadable_reason(AgentProvider::Codex),
            "this session's agent, Codex, cannot read board comments"
        );
    }
}
