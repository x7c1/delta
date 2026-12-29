//! The echo-deadline watchdog: the last-resort recovery for a dispatched send
//! whose keystrokes vanish without leaving any trace at all.
//!
//! Every other recovery Delta has is event-driven — a turn end, a compact
//! summary, a browser cancel — and each needs *something* to
//! arrive before it can act. The failure this file exists for produces nothing
//! to arrive: Claude Code's TUI puts up an interactive modal between turns, the
//! pasted text is swallowed whole (it appears in no scrollback, composer, or
//! transcript) and the trailing Enter answers the modal instead of submitting a
//! prompt. No user message, no `UserPromptSubmit`, no turn boundary. The turn
//! machine sits in [`TurnState::AwaitingEcho`] forever, the row stays
//! `dispatched`, and everything queued behind it waits for a turn that will
//! never end.
//!
//! So the absence itself is made observable: a send that has been awaited for
//! longer than [`LaunchConfig::echo_deadline`] is fed
//! [`TurnInput::EchoDeadline`], and the recovery from there rides machinery
//! that already exists — the requeue budget in
//! [`turn_input`](crate::interactor::turn_input). One deadline returns the send
//! to `queued` and re-types it; a second parks it (the row stays in the queue
//! holding for an explicit release, with [`SessionEvent::SendParked`]
//! explaining why) and the queue behind it drains past it.
//! Two dispatches are enough to tell "the modal was up for a moment" from "the
//! keystrokes can never land".
//!
//! Nothing here is specific to the modal that exposed it: whatever swallows a
//! keystroke silently — a human pressing `Escape` in the attached pane, a TUI
//! state Delta has never seen — is caught by the same net, because the signal
//! is the silence.
//!
//! The silence only counts once keystrokes could have reached a ready
//! `claude`. A session still inside its resume-readiness window (its first
//! prompt held back until the resume settles) and a fresh spawn not yet bound
//! (its first prompt riding the command line until `claude` is ready, which a
//! trust dialog or a slow MCP startup can stretch past the deadline) are
//! exempt; their waits start when the held prompt is typed and when the spawn
//! binds. A launch that never becomes ready is the pending-spawn watchdog's to
//! reap. Recovering here instead would re-type a prompt that is still on its
//! way and send an `Escape` into whatever dialog the launch is showing.
//!
//! A **slash-command** send reads the same silence the other way. Claude Code
//! runs a local command (`/cost`, `/model`, …) with no hook and, from 2.1.286
//! on, no transcript line, so the silence is the command having run: after the
//! much shorter [`LaunchConfig::slash_command_echo_deadline`] the send settles
//! as delivered and the queue moves on, with no re-type and no park. A single
//! `Escape` still goes into the pane first: some local commands do not
//! print-and-exit but leave a dialog up (`/cost` opens the usage panel, `/model`
//! the model picker), and that dialog would swallow the next queued send's
//! keystrokes — or, for the picker, take its Enter as a selection.
//!
//! `/compact` is the exception among them: it is still at work when that short
//! deadline passes, the `Escape` would cancel it, and its outcome does reach the
//! transcript. It gets [`COMPACT_DEADLINE`] instead.
//!
//! [`LaunchConfig::echo_deadline`]: crate::launch_config::LaunchConfig::echo_deadline
//! [`LaunchConfig::slash_command_echo_deadline`]: crate::launch_config::LaunchConfig::slash_command_echo_deadline

use std::time::Instant;

use delta_attribution::claude_format;

use crate::error::Result;
use crate::interactor::session_actor::actor::SessionContext;
use crate::interactor::session_actor::runtime::COMPACT_DEADLINE;
use crate::interactor::turn_input::RequeueOutcome;
use crate::ports::{GitWorktree, SessionEvent, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::turn::{TurnInput, TurnState};

impl<T, X, S, W, G> SessionContext<'_, T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Give up on this session's outstanding send if nothing at all has been
    /// heard about it before its deadline, and flush the queue behind it.
    ///
    /// A no-op — the overwhelming common case — unless a send is genuinely
    /// being awaited and its wait has run past the deadline (see
    /// [`SessionRuntime::expired_echo_deadline`], which also holds the sweep
    /// off while a resume's first prompt is still deliberately held, and while
    /// a fresh spawn's command-line first prompt waits for the launch to bind).
    /// In either window nothing has been typed, so neither the `Escape` nor
    /// the re-type below may reach the pane.
    ///
    /// When the deadline does fire:
    ///
    /// 1. [`TurnInput::EchoDeadline`] returns the machine to
    ///    [`TurnState::Idle`] and orphans the send as a requeue, which the
    ///    budget turns into either a retry or a park — or, for a slash-command
    ///    send, settles it as delivered (a local command that ran), so step 3
    ///    only promotes whatever was queued behind it.
    /// 2. On a retry, a single `Escape` is injected into the pane before the
    ///    re-type — the same primitive the dispatched-send cancel uses. The
    ///    deadline means *something* is holding the keystrokes; `Escape`
    ///    dismisses a lingering modal and discards a partially-landed composer
    ///    draft, so the re-type stays idempotent even in the "text landed but
    ///    Enter was eaten" variant. A settled slash command gets the same
    ///    single `Escape` before its follow-up is promoted: a local command
    ///    such as `/cost` or `/model` can leave a dialog open that would
    ///    otherwise swallow the follow-up's keystrokes (and, in the model
    ///    picker, take its Enter as a selection). On an idle prompt the
    ///    `Escape` is harmless. Nothing else types with a leading `Escape`: the
    ///    normal dispatch and the compact re-dispatch have no reason to
    ///    suspect the pane's state, and a slash command that echoed (a skill
    ///    or custom command — really a prompt) never reaches this sweep.
    /// 3. The queued-send flush runs in the same actor turn, so the requeued
    ///    send re-types immediately instead of waiting for the next unrelated
    ///    idle signal — and after a park, the send queued behind it dispatches
    ///    there and then. The flush picks the session's oldest `queued` row,
    ///    which after a requeue is necessarily the requeued send itself: it was
    ///    the outstanding one, so every other open send was composed after it
    ///    and carries a higher id. The `Escape` of step 2 is awaited before
    ///    this flush starts, and both run inside the session actor's single
    ///    turn, so no dispatch the settle unblocks can reach the pane ahead of
    ///    it.
    ///
    /// `now` is injected (rather than read here) so the sweep is deterministic
    /// under test, exactly like the launch watchdog's reap: the server loop
    /// passes `Instant::now()`, tests advance a synthetic clock. Returns the
    /// [`SessionEvent::SendDispatched`] the flush produced, if any, for the
    /// caller to broadcast.
    ///
    /// [`SessionRuntime::expired_echo_deadline`]: crate::interactor::session_actor::runtime::SessionRuntime::expired_echo_deadline
    pub(in crate::interactor) async fn sweep_echo_deadline(
        &mut self,
        now: Instant,
    ) -> Result<Option<SessionEvent>> {
        // A compaction that just finished has its own recovery for the awaited
        // send, decided on this sweep once its wait is over; until then the
        // send's keystrokes are queued in Claude Code or about to be typed
        // again, and the `Escape` below would cancel what Claude Code holds.
        if self.run_due_compact_redispatch(now).await? {
            return Ok(None);
        }
        let Some(send_id) = self.state.expired_echo_deadline(
            now,
            self.launch.echo_deadline,
            self.launch.slash_command_echo_deadline,
        ) else {
            return Ok(None);
        };
        let slash_command = matches!(
            self.state.turn(),
            TurnState::AwaitingEcho {
                slash_command: true,
                ..
            }
        );
        if slash_command
            && !self.state.awaited_echo_for(now, COMPACT_DEADLINE)
            && self.is_compact(send_id).await?
        {
            return Ok(None);
        }
        if slash_command {
            tracing::info!(
                session_id = %self.id,
                send_id,
                deadline_ms = self.launch.slash_command_echo_deadline.as_millis(),
                "dispatched slash command produced no echo before its deadline; \
                 treating it as a local command that ran, so the send is settled as \
                 delivered and the turn released without a re-type"
            );
        } else {
            tracing::warn!(
                session_id = %self.id,
                send_id,
                deadline_ms = self.launch.echo_deadline.as_millis(),
                "dispatched send produced no echo and no other signal before its deadline; \
                 its keystrokes were swallowed (a TUI dialog, or an Escape in the pane), so \
                 the turn is released and the send retried once before being parked"
            );
        }

        // Read before the settle below moves the row out of `dispatched`: the
        // thread the command's turn ran on, for the turn-end notice.
        let command_thread = if slash_command {
            self.store.send(send_id).await?.map(|send| send.thread_id)
        } else {
            None
        };

        let (next, requeued) = self
            .apply_turn_input_reporting(TurnInput::EchoDeadline { send_id })
            .await?;
        let command_settled = slash_command && next == TurnState::Idle;

        if command_settled {
            // The command's degenerate turn ended with no `Stop`, exactly as
            // it does when an older transcript's command line resolves it
            // (`TurnInput::CommandResolved`), so the browser is told the same
            // way: `TurnInterrupted` clears its "In progress" state and
            // refetches the open sends, which no longer hold the command.
            self.emit_async_event(SessionEvent::TurnInterrupted {
                session_id: self.id.clone(),
                thread_id: command_thread,
            });
        }

        if requeued == Some(RequeueOutcome::Requeued) || command_settled {
            // Clear whatever is holding the pane before the flush types into
            // it: after a retry, the dialog that swallowed the send; after a
            // settled slash command, the dialog the command itself may have
            // opened. Awaited here, before the flush below, so the follow-up
            // can never land in the dialog. Best-effort by design: a pane that
            // cannot take the Escape cannot take the next send either, and the
            // following flush surfaces that failure through its own
            // cancel-on-dispatch-failure path — so a failed key injection must
            // not abort the recovery or keep the settled command's turn held.
            self.escape_pane_before_flush().await;
        }

        // Flush now rather than waiting for an unrelated idle signal: after a
        // retry this is the re-type itself, and after a park it promotes
        // whatever was stuck behind the parked head.
        //
        // A dispatch failure is logged rather than propagated, mirroring the
        // resume tick: `dispatch_queued_send` already cancelled the row it
        // failed on, so propagating buys no recovery — it would only abort the
        // sweep and drop the `SendDispatched` broadcasts the *other* sessions'
        // flushes produced in this same tick, leaving their browsers showing a
        // send as still queued. Whatever swallows keystrokes tends to hit
        // several panes at once, so those siblings are exactly the sends this
        // tick just rescued.
        match self.dispatch_queued_send().await {
            Ok(event) => Ok(event),
            Err(err) => {
                tracing::warn!(
                    session_id = %self.id,
                    error = %crate::with_causes(&err),
                    "failed to re-type or promote a send after its echo deadline"
                );
                Ok(None)
            }
        }
    }

    /// Whether `send_id` is Claude Code's `/compact`.
    async fn is_compact(&self, send_id: i64) -> Result<bool> {
        let send = self.store.send(send_id).await?;
        Ok(send.is_some_and(|send| claude_format::is_compact_send(&send.text)))
    }

    /// Inject a single `Escape` into the session's pane, logging (but
    /// swallowing) a failure. Nothing happens when the session has no live
    /// pane — there is no dialog or composer state to discard.
    async fn escape_pane_before_flush(&mut self) {
        let Some(pane) = self.state.handle().map(|handle| handle.pane.clone()) else {
            return;
        };
        if let Err(err) = self.press_escape(&pane).await {
            tracing::warn!(
                session_id = %self.id,
                error = %crate::with_causes(&err),
                "failed to clear the pane before typing into it after an echo deadline \
                 (continuing: the next dispatch reports its own failure)"
            );
        }
    }
}
