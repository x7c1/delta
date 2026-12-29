use std::time::Instant;

use delta_attribution::{claude_format, prompt_queue_effects, Effect, OutstandingSend};

use crate::error::Result;
use crate::interactor::session_actor::actor::SessionContext;
use crate::interactor::session_actor::runtime::QUEUED_SEND_RECORD_WAIT;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::turn::TurnState;

impl<T, X, S, W, G> SessionContext<'_, T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Re-type the send this session is still waiting to hear about, leaving
    /// its status as `Dispatched`.
    ///
    /// Drives recovery after Claude Code's auto- or manual `/compact`: the
    /// compaction routine can swallow a prompt the user keyed in at the same
    /// moment, so an `OutstandingSend` that reached `Dispatched` (PTY
    /// keystrokes flushed) is stuck behind a missing echo and the pending
    /// chip never clears. Re-typing the same text submits it as a fresh
    /// prompt, and the `UserPromptSubmit` that follows consumes the send by
    /// position — whatever text Claude Code ends up reporting for it.
    /// Statuses stay `Dispatched` so the turn machine's `AwaitingEcho` head
    /// is unchanged; only the keystrokes are re-sent. (Which transcript line
    /// the send is attributed to is decided by position too — the first human
    /// line ingested after the dispatch — and does not gate any of this.)
    ///
    /// "Stuck" is read from the turn machine, not from the rows: only
    /// [`TurnState::AwaitingEcho`] means no prompt submission has been heard
    /// for the send yet. A row also sits at `Dispatched` while the turn is
    /// already `InFlight { send_id: Some(_) }` — there the send *was*
    /// delivered and the transcript ingest has simply not caught up yet: the
    /// first human line it ingests claims the row, a rewritten echo included,
    /// and if the turn ends before any does, the row settles instead.
    /// Re-typing that one would deliver the same message twice, which is
    /// precisely the duplicate this recovery exists to avoid. The
    /// single-outstanding rule leaves at most one awaited send, so at most
    /// one is ever re-typed.
    ///
    /// Both detection paths reach this helper through
    /// [`Self::try_redispatch_after_compact`], which owns the debounce so
    /// the live hook and the ingest signal do not double-submit, and
    /// [`Self::run_due_compact_redispatch`], which calls it once Claude Code
    /// has had time to record that it queued the send.
    ///
    /// A prompt Claude Code put in its own queue was not swallowed: Claude Code
    /// submits it by itself after the compaction. Typing it again would deliver
    /// it twice, and the second copy — with no send left to claim it — would
    /// land on `main` together with the reply.
    ///
    /// Nor is a `/compact` typed again: it is what just ran.
    ///
    /// A no-op when the session has no live pane (closed) or no send is
    /// being awaited. A failed `send_line` short-circuits and is returned to
    /// the caller — there is no graceful recovery from a dead pane
    /// mid-recovery, and the caller can decide whether to surface it.
    pub(in crate::interactor) async fn redispatch_stuck_dispatched(&mut self) -> Result<usize> {
        let Some(pane) = self.state.handle().map(|h| h.pane.clone()) else {
            return Ok(0);
        };
        let TurnState::AwaitingEcho { send_id, .. } = self.state.turn() else {
            return Ok(0);
        };
        if self.state.claude_has_awaited_send() {
            tracing::info!(
                session_id = %self.id.as_str(),
                send_id,
                "Claude Code holds the awaited send in its own prompt queue; \
                 not re-typing it after the compaction"
            );
            return Ok(0);
        }
        let sends = self.store.dispatched_sends(self.id).await?;
        let Some(send) = sends.into_iter().find(|s| s.id == send_id) else {
            // The turn machine awaits a send the store no longer reports as
            // dispatched (cancelled underneath it, or a row/turn drift worth
            // knowing about). Nothing to re-type, but do not swallow it.
            tracing::warn!(
                session_id = %self.id.as_str(),
                send_id,
                "awaited send has no dispatched row; skipping compact re-dispatch"
            );
            return Ok(0);
        };
        if claude_format::is_compact_send(&send.text) {
            // The compaction that just finished is the one this send asked for
            // (or makes it pointless). Its outcome is about to be ingested and
            // settles the send; typing it again would compact twice.
            return Ok(0);
        }
        self.tmux.send_line(&pane, &send.text).await?;
        // The wait for the echo starts over from these keystrokes, so the
        // echo-deadline watchdog must measure from here — otherwise a
        // compaction long enough to have consumed the deadline would leave
        // the freshly re-typed send looking overdue the instant it lands.
        // (This path costs no requeue budget: the status stays `Dispatched`
        // and the turn machine is untouched.)
        self.state.restamp_awaiting_echo();
        Ok(1)
    }

    /// Learn whether Claude Code has queued the awaited send, from transcript
    /// lines the background tail has not reached yet.
    ///
    /// The decision to re-type is taken on the echo-deadline sweep, which can
    /// run before the tail's next tick, and Claude Code submits its queue right
    /// after the compaction. The lines are only looked at: the cursor stays, so
    /// the tail still ingests them with everything else in them.
    ///
    /// Best-effort: a transcript that cannot be read leaves the decision to what
    /// is already known.
    async fn look_for_queued_send(&mut self) -> Result<()> {
        let Some(path) = self
            .store
            .session(self.id)
            .await?
            .and_then(|session| session.transcript_path)
        else {
            return Ok(());
        };
        let from = self.store.transcript_lines_read(self.id).await?;
        let read = match self.transcript.read_from(&path, from).await {
            Ok(read) => read,
            Err(err) => {
                tracing::warn!(
                    session_id = %self.id.as_str(),
                    error = %crate::with_causes(&err),
                    "could not check whether Claude Code queued the awaited send"
                );
                return Ok(());
            }
        };
        let outstanding = self
            .store
            .head_dispatched_send(self.id)
            .await?
            .as_ref()
            .map(OutstandingSend::from);
        for effect in prompt_queue_effects(&read.prompt_queue, outstanding.as_ref()) {
            if let Effect::SendInPromptQueue { send_id, place } = effect {
                self.state.note_prompt_queue(send_id, place);
            }
        }
        Ok(())
    }

    /// Claim the debounce window for the supplied `source` and, on success,
    /// schedule the decision whether to re-type the awaited send. The shared
    /// entry point for both detection paths — the live
    /// `SessionStart(source=compact)` hook and the ingestion-time
    /// `Effect::AutoCompactFinished` — so a session that fires both for the
    /// same compact event re-types at most once.
    ///
    /// The decision is not taken here: Claude Code records that it queued a
    /// prompt typed during the compaction only a moment after the keystrokes,
    /// and the compaction's signal can arrive first. Deciding now would type a
    /// queued prompt a second time. The echo-deadline sweep takes the decision
    /// once [`QUEUED_SEND_RECORD_WAIT`] has passed
    /// ([`Self::run_due_compact_redispatch`]).
    ///
    /// `source` is folded into the structured log only; behaviour is the
    /// same for both call sites.
    ///
    /// [`QUEUED_SEND_RECORD_WAIT`]: crate::interactor::session_actor::runtime::QUEUED_SEND_RECORD_WAIT
    pub(in crate::interactor) fn try_redispatch_after_compact(&mut self, source: &str) {
        let now = Instant::now();
        if !self.state.try_claim_auto_compact_redispatch(now) {
            tracing::debug!(
                session_id = %self.id.as_str(),
                source,
                "compact re-dispatch suppressed by debounce \
                 (already covered this compact event)"
            );
            return;
        }
        let TurnState::AwaitingEcho { send_id, .. } = self.state.turn() else {
            return;
        };
        self.state.schedule_compact_redispatch(send_id, now);
        tracing::info!(
            session_id = %self.id.as_str(),
            source,
            send_id,
            wait_ms = QUEUED_SEND_RECORD_WAIT.as_millis() as u64,
            "compaction finished with a send awaited; waiting for Claude Code's \
             record that it queued the send before deciding to re-type it"
        );
    }

    /// Decide, once its wait is over as of `now`, whether to re-type the send a
    /// finished compaction left awaited ([`Self::try_redispatch_after_compact`]).
    ///
    /// Returns `true` while a re-dispatch is scheduled (waiting or decided
    /// here): the caller, the echo-deadline sweep, leaves the send's deadline
    /// alone then, since its keystrokes are either queued in Claude Code or
    /// about to be typed afresh. `false` when none is scheduled.
    ///
    /// The transcript is read again for Claude Code's queue record first
    /// ([`Self::look_for_queued_send`]), since the tail may not have reached it
    /// yet. The send is re-typed only if it is still the one awaited: an echo
    /// that arrived during the wait, or a send cancelled in it, leaves nothing
    /// to recover.
    pub(in crate::interactor) async fn run_due_compact_redispatch(
        &mut self,
        now: Instant,
    ) -> Result<bool> {
        if !self.state.compact_redispatch_pending() {
            return Ok(false);
        }
        let Some(send_id) = self.state.take_due_compact_redispatch(now) else {
            return Ok(true);
        };
        let still_awaited = matches!(
            self.state.turn(),
            TurnState::AwaitingEcho { send_id: awaited, .. } if awaited == send_id
        );
        if !still_awaited {
            tracing::debug!(
                session_id = %self.id.as_str(),
                send_id,
                "the send a compaction left awaited was heard of during the wait; \
                 nothing to re-type"
            );
            return Ok(true);
        }
        self.look_for_queued_send().await?;
        let count = self.redispatch_stuck_dispatched().await?;
        tracing::info!(
            session_id = %self.id.as_str(),
            send_id,
            count,
            "decided the compact re-dispatch after waiting for a queue record"
        );
        Ok(true)
    }
}
