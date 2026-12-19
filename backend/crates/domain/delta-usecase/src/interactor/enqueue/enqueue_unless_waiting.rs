use delta_model::{Send, SendStatus, ThreadId};

use crate::error::Result;
use crate::interactor::session_actor::actor::SessionContext;
use crate::ports::{GitWorktree, SessionEvent, SessionStore, TmuxDriver, Transcript, Workspace};

impl<T, X, S, W, G> SessionContext<'_, T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Enqueue `text` to a thread of this session as
    /// [`Self::enqueue_to_thread`] does a plain send, unless a send with the
    /// same text is already waiting for this session, not yet typed: then
    /// nothing is added and `None` is returned.
    ///
    /// Waiting means a `queued` row the queue will dispatch on its own, or the
    /// first prompt a resume holds until the resumed agent is ready. A held
    /// row (restored at boot, or parked by the echo deadline) does not count:
    /// it waits for the user to release it, so it would never reach the agent
    /// on its own. Running on the session's actor, the check and the enqueue
    /// are not interleaved with another send to the session.
    pub(in crate::interactor) async fn enqueue_to_thread_unless_waiting(
        &mut self,
        thread_id: ThreadId,
        text: &str,
    ) -> Result<Option<(Send, Vec<SessionEvent>)>> {
        if self.send_waiting_with(text).await? {
            tracing::debug!(
                session_id = %self.id,
                "a send with the same text is already waiting; not adding another"
            );
            return Ok(None);
        }
        self.enqueue_to_thread(thread_id, None, text, None)
            .await
            .map(Some)
    }

    /// Whether a send of `text` is waiting for this session, not yet typed.
    async fn send_waiting_with(&self, text: &str) -> Result<bool> {
        if self.state.held_prompt() == Some(text) {
            return Ok(true);
        }
        let open = self.store.open_sends(self.id).await?;
        Ok(open.iter().any(|send| {
            send.status == SendStatus::Queued && send.held_at.is_none() && send.text == text
        }))
    }
}
