//! Sweeping lingering running subagents when the session's `claude` process is
//! confirmed gone.
//!
//! The "Subagent running" indicator is lit from parent-transcript ingest: for
//! every `Agent`/`Task` tool_use, and for the `<forked-skill-launch>` element a
//! harness-forked skill leaves instead of one (always a BACKGROUND entry, so
//! this sweep is the only thing that can clear it once the process is gone). A
//! FOREGROUND entry is swept when the turn returns to idle; a BACKGROUND entry
//! deliberately outlives its launching turn and is cleared only when its
//! completion is folded — the harness-injected `<task-notification>`, or the
//! parent's own `TaskOutput` retrieval of the result (`Effect::SubagentCompleted`
//! → [`SessionRuntime::finish_subagent`]). That fold-driven clear works only
//! while the process is alive to keep producing transcript lines.
//!
//! Once the process is gone no more of this session's transcript is ingested,
//! so a background entry's completion can never be folded — its indicator
//! would stay lit forever. This helper is invoked from every graceful "process
//! gone" signal (`on_session_end`'s normal-end AND failed-resume paths, and
//! `close_session`) to clear whatever running entries remain, emitting the
//! events and dropping the persisted state a live-only clear would have.
//!
//! [`SessionRuntime::finish_subagent`]:
//!     crate::interactor::session_actor::runtime::SessionRuntime::finish_subagent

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
    /// Sweep any running-subagent entries left over now that the session's
    /// `claude` process is confirmed gone, returning a
    /// [`SessionEvent::SubagentFinished`] for each so the caller can broadcast
    /// them to live viewers.
    ///
    /// Call this AFTER the `TurnInput::Close` transition: `Close` already swept
    /// the foreground entries (a foreground subagent cannot outlive its turn),
    /// so what remains here is the BACKGROUND entries whose completion
    /// `<task-notification>` can no longer arrive. For each drained entry this:
    ///
    /// - emits `SubagentFinished` (mirroring the `Effect::SubagentCompleted`
    ///   sync path) so a live viewer's indicator / unread badge clears
    ///   immediately rather than waiting for a notification that never comes;
    /// - calls [`SubagentLaunchStore::clear_subagent_launch`](crate::ports::SubagentLaunchStore::clear_subagent_launch) to drop the persisted
    ///   launch row, so a later stray notification cannot double-fire and a
    ///   re-adoption cannot resurrect the entry from persisted state.
    ///
    /// The sweep cannot fail. A store error while clearing one launch row is
    /// logged at `warn` (with the session and tool_use ids) and the sweep
    /// carries on: that entry's `SubagentFinished` is still emitted, and so are
    /// every other entry's. The process is gone either way and the in-memory
    /// entries are already drained, so stopping would only strand the viewers'
    /// indicators; the cost of the failure is a leftover launch row (see below
    /// for what can still read it back).
    ///
    /// On the resume point: the in-memory `running_subagents` set is rebuilt
    /// from persisted launch rows in exactly one place, the re-adoption of a
    /// pane that survived a restart of Delta (`restore_running_subagents`),
    /// which lights every outstanding row the fold marked as having lit the
    /// indicator. A resume does not rebuild it: `sync_transcript` reads only
    /// NEW lines past a per-session line cursor, the line that lit the
    /// indicator sits behind that cursor, and the resume drops the rows its
    /// previous process left lit. Clearing the launch row here is therefore
    /// what keeps a swept entry from being lit again by a later re-adoption:
    /// a row this sweep failed to clear is the one way it can come back, until
    /// the next resume or sweep drops it.
    ///
    /// This is the shared body behind all three process-gone call sites;
    /// keeping it in one place ensures they emit and persist identically.
    pub(in crate::interactor) async fn sweep_running_subagents_on_process_gone(
        &mut self,
    ) -> Vec<SessionEvent> {
        let drained = self.state.drain_running_subagents();
        let mut events = Vec::with_capacity(drained.len());
        for subagent in drained {
            tracing::info!(
                session_id = %self.id,
                tool_use_id = %subagent.tool_use_id,
                background = subagent.background,
                "clearing a lingering running subagent because the session's process \
                 is gone; its completion notification can no longer arrive"
            );
            if let Err(err) = self
                .store
                .clear_subagent_launch(self.id, &subagent.tool_use_id)
                .await
            {
                tracing::warn!(
                    session_id = %self.id,
                    tool_use_id = %subagent.tool_use_id,
                    error = %crate::with_causes(&err),
                    "clearing the launch row of a swept subagent failed; the row is \
                     left behind, but its SubagentFinished is still emitted so a \
                     live viewer's indicator clears"
                );
            }
            events.push(SessionEvent::SubagentFinished {
                session_id: self.id.clone(),
                tool_use_id: subagent.tool_use_id,
            });
        }
        events
    }
}
