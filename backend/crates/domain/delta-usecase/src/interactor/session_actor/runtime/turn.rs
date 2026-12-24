//! The turn state machine's runtime application: applying one input,
//! reading the current phase, the echo-deadline stamp, and the turn-end /
//! session-deletion clears.

use std::time::{Duration, Instant};

use delta_attribution::PromptQueuePlace;

use crate::turn::{transition, Transition, TurnInput, TurnState};

use super::SessionRuntime;

/// How many times one send may be returned to `queued` by the turn machine
/// before Delta stops re-dispatching it and parks it instead.
///
/// The budget covers exactly one situation: *nobody ever heard about the
/// send*. No prompt submission arrived while it was outstanding, so its
/// keystrokes never became a prompt at all. (A prompt that does arrive consumes
/// the send by position, whatever its text says, so a rewritten echo no longer
/// spends anything here — that used to be this budget's main customer.)
///
/// One retry, not zero: keystrokes swallowed once — a TUI modal eating the
/// paste and its trailing Enter, a compaction landing on top of them — really
/// do arrive on the next attempt, and losing a composed message to a single
/// hiccup would be worse than the retry. Not more than one: whatever ate them
/// may still be there, each attempt costs a full model turn, and a send that
/// vanished twice is better handed back to the user (parked — held in the
/// queue until they release or cancel it) than re-typed forever. Two
/// dispatches are enough to tell the two apart.
pub const MAX_REQUEUES_PER_SEND: u32 = 1;

/// How long a dispatched send may wait for its `UserPromptSubmit` echo before
/// the watchdog gives up on hearing anything and feeds the turn machine a
/// [`TurnInput::EchoDeadline`].
///
/// Deliberately generous, like the launch deadlines: the real echo loop
/// (keystrokes → tmux → the TUI submitting → the hook reaching Delta) has been
/// measured at worst a handful of seconds under load, and an auto-compaction
/// starting the instant the keystrokes land stretches that window further — but
/// Claude Code records a prompt it holds meanwhile, and the deadline does not
/// run for one it holds (see `SessionRuntime::note_prompt_queue`). Anything
/// past a minute of complete silence is not a slow echo, it is a lost one: the
/// keystrokes were swallowed by something Delta cannot see (a TUI modal eating
/// the paste and its trailing Enter, a human pressing Escape in the attached
/// pane), and no event will ever arrive to say so.
///
/// Overridable via `DELTA_ECHO_DEADLINE_MS` (see the server's
/// `launch_from_env`) so the fake end-to-end suite can exercise the whole
/// retry-then-park path in seconds.
pub const ECHO_DEADLINE: Duration = Duration::from_secs(60);

/// How long a dispatched **slash-command** send may wait for its
/// `UserPromptSubmit` echo before the watchdog treats the silence as the
/// command having run.
///
/// A local command such as `/cost` fires no hook and, from Claude Code 2.1.286
/// on, writes nothing to the transcript either, so silence is the only way its
/// turn ends; the deadline then settles the send as delivered rather than
/// requeueing it (see [`TurnInput::EchoDeadline`]). A slash command that is
/// really a prompt (a skill or a custom command) echoes within seconds, so this
/// value only decides how long a local command keeps the session busy — which
/// is why it is far shorter than [`ECHO_DEADLINE`].
///
/// Overridable via `DELTA_SLASH_COMMAND_ECHO_DEADLINE_MS` (see the server's
/// `launch_from_env`) so the fake end-to-end suite can free a session in
/// seconds.
pub const SLASH_COMMAND_ECHO_DEADLINE: Duration = Duration::from_secs(10);

/// How long a dispatched `/compact` may go without its outcome before it is
/// treated like any other slash command that ran.
///
/// A compaction writes its outcome to the transcript when it ends, and that is
/// what settles the send. This only keeps a session from being held forever
/// should the outcome never come, so it lies far beyond any compaction (the
/// longest seen took about 80 seconds): reaching it presses `Escape`, which
/// would cancel one still running.
pub const COMPACT_DEADLINE: Duration = Duration::from_secs(10 * 60);

impl SessionRuntime {
    /// The session's current turn state.
    pub fn turn(&self) -> TurnState {
        self.turn
    }

    /// Apply one input to the turn state machine, returning the full
    /// transition (the caller executes the orphan disposition and logs
    /// anomalies). The transition table lives in the `turn` module.
    ///
    /// A transition back to [`TurnState::Idle`] (stop, interrupt, close) also
    /// drops every pending permission dialog and the pending question: they all
    /// blocked that turn, so the turn ending — however it ended — makes them moot.
    /// This is the same lifecycle the browser notices have. After a stop or an
    /// interrupt the provider has already settled or abandoned those requests, so
    /// Delta only drops its mirror of them; a close settles them itself first
    /// (`SessionContext::settle_pending_permissions`, run before `TurnInput::Close`
    /// precisely because this drop announces nothing), leaving nothing here to drop.
    pub fn apply_turn(&mut self, input: TurnInput) -> Transition {
        let previous = self.turn;
        let result = transition(self.turn, input);
        self.turn = result.next;
        // Keep the echo-deadline stamp in lockstep with the state it measures:
        // stamped on ENTERING a wait (a fresh dispatch, or a dispatch that
        // replaced an older one), cleared on leaving it. Re-entering the same
        // wait — the no-op arms that keep `AwaitingEcho { same id }` — keeps
        // the original stamp, so a stray stale input cannot postpone the
        // deadline indefinitely.
        match result.next {
            TurnState::AwaitingEcho { .. } if previous != result.next => {
                self.awaiting_echo_since = Some(Instant::now());
                self.awaited_in_prompt_queue = None;
            }
            TurnState::AwaitingEcho { .. } => {}
            _ => {
                self.awaiting_echo_since = None;
                self.awaited_in_prompt_queue = None;
            }
        }
        // A consumed send has left the outstanding set for good — whether a
        // prompt submission consumed it or a slash command resolved it — so
        // dropping its budget here (not only on the orphan dispositions) keeps
        // the map bounded by the sends in flight, not by the session's
        // lifetime.
        match input {
            TurnInput::PromptSubmitted {
                send_id: Some(send_id),
            }
            | TurnInput::CommandResolved { send_id } => self.forget_requeues(send_id),
            _ => {}
        }
        // A new prompt (or the pane going away) ends the window in which a
        // stopped turn's late interrupt marker may still arrive.
        if matches!(input, TurnInput::PromptSubmitted { .. } | TurnInput::Close) {
            self.stopped_turn_marker_expected = false;
        }
        if result.next == TurnState::Idle {
            self.pending_permissions.clear();
            self.pending_question = None;
            // A FOREGROUND subagent cannot outlive the turn that spawned it:
            // once the turn ends (stop, interrupt, close) any still-running
            // foreground entry is moot, so drop it. This also covers the case
            // where a foreground `PostToolUse(Agent)` was somehow missed — the
            // turn end clears it rather than leaving a stuck indicator. A
            // BACKGROUND subagent (`run_in_background: true`) deliberately
            // outlives the launching turn: it keeps running after the turn
            // returns to idle, so it is kept here and removed only when its
            // completion `<task-notification>` is folded.
            self.running_subagents.retain(|s| s.background);
            // The streaming cursor belongs to the turn that just ended; the
            // next turn's first un-indexed fragment starts at index 0.
            self.streaming_cursor = None;
        }
        result
    }

    /// Drop the turn state without any orphan handling. Used when the session
    /// row itself is being deleted (its sends go with it by cascade).
    ///
    /// Unlike [`Self::apply_turn`], this clears the WHOLE running set including
    /// background subagents: the session is being deleted, so no later
    /// completion notification can arrive to finish a background entry — keeping
    /// one would pin a doomed actor alive forever.
    ///
    /// The buffered `PostToolUse` agent ids go for the same reason: with the
    /// session gone, no `tool_use` line of its can ever be folded again, so a
    /// buffered id has nothing left to attach to (see the
    /// `pending_post_tool_use_agent_ids` field docs).
    pub fn forget_turn(&mut self) {
        self.turn = TurnState::Idle;
        self.awaiting_echo_since = None;
        self.awaited_in_prompt_queue = None;
        self.pending_permissions.clear();
        self.pending_question = None;
        self.running_subagents.clear();
        self.pending_post_tool_use_agent_ids.clear();
        self.streaming_cursor = None;
        self.requeues_per_send.clear();
        self.stopped_turn_marker_expected = false;
    }

    /// Record that the user stopped the in-flight turn by pressing `Escape` in
    /// the pane from the browser, and Delta has already ended the turn.
    ///
    /// Claude Code may still write a `[Request interrupted by user]` marker for
    /// that Escape (it does when it was streaming a reply; it writes nothing
    /// when the prompt had not produced output yet). That marker belongs to the
    /// turn the stop already ended, so it must not end another one: by the time
    /// it is ingested the next queued send may already be awaiting its echo,
    /// and an interrupt there would requeue — and re-type — that send. The
    /// next ingested marker therefore consumes this expectation
    /// ([`Self::take_stopped_turn_marker`]) instead of reaching the turn
    /// machine.
    ///
    /// The expectation ends with the next prompt submission: the
    /// `UserPromptSubmit` hook syncs the transcript before it moves the
    /// machine, and Claude Code writes the marker before it accepts the next
    /// prompt, so a marker for the stopped turn has been consumed by then. A
    /// later marker belongs to the new turn and ends it as usual.
    pub fn expect_stopped_turn_marker(&mut self) {
        self.stopped_turn_marker_expected = true;
    }

    /// Consume the expectation [`Self::expect_stopped_turn_marker`] recorded,
    /// reporting whether an interrupt marker just ingested belongs to the
    /// already-stopped turn (and must be ignored).
    pub fn take_stopped_turn_marker(&mut self) -> bool {
        std::mem::take(&mut self.stopped_turn_marker_expected)
    }

    /// Spend one requeue from `send_id`'s budget, reporting whether the send
    /// may still be returned to `queued` (and so re-dispatched on the next
    /// idle). `false` means the budget is exhausted: the caller must park the
    /// send instead of requeueing it, or the dispatch⇄silence cycle never ends
    /// (whatever swallowed the keystrokes swallows the re-typed ones too). See
    /// [`MAX_REQUEUES_PER_SEND`] and the `requeues_per_send` field docs for why
    /// the cap is where it is.
    pub fn claim_requeue(&mut self, send_id: i64) -> bool {
        let spent = self.requeues_per_send.entry(send_id).or_insert(0);
        *spent += 1;
        *spent <= MAX_REQUEUES_PER_SEND
    }

    /// Drop `send_id`'s requeue budget: the send left the outstanding set
    /// (matched, cancelled, or parked), so its retry history is moot.
    pub fn forget_requeues(&mut self, send_id: i64) {
        self.requeues_per_send.remove(&send_id);
    }

    /// How many requeues `send_id` has spent, for the tests that assert a path
    /// claimed none (a slash-command resolution must not touch the budget).
    /// Read-only, unlike [`Self::claim_requeue`], which spends one.
    #[cfg(test)]
    pub(crate) fn requeues_spent(&self, send_id: i64) -> u32 {
        self.requeues_per_send.get(&send_id).copied().unwrap_or(0)
    }

    /// Move the start of the current echo wait `by` into the past, for the
    /// tests that need a wait older than the deadline at a moment when the
    /// live clock has barely moved (a launch that took minutes to bind).
    /// Sweeping with a future `now` cannot stand in for this: the restart
    /// under test also stamps from the live clock, so a future `now` would
    /// find the restarted wait expired too. A no-op when no send is being
    /// awaited.
    #[cfg(test)]
    pub(crate) fn backdate_awaiting_echo(&mut self, by: Duration) {
        if let Some(since) = self.awaiting_echo_since {
            self.awaiting_echo_since = Some(
                since
                    .checked_sub(by)
                    .expect("the monotonic clock has run longer than the backdate"),
            );
        }
    }

    /// Restart the echo-deadline clock for the send currently being awaited.
    ///
    /// [`Self::apply_turn`] stamps the clock when the wait *begins*, which
    /// covers every path that types keystrokes as part of a transition. Three
    /// paths start the real wait for an already-outstanding send without any
    /// transition at all — the compact re-dispatch, the resume settle typing a
    /// held first prompt, and a fresh spawn binding while its command-line
    /// first prompt is outstanding ([`Self::bind_pending_spawn`]) — and each
    /// calls this. Without it, a send held across a slow resume or launch would
    /// be measured from the moment its row was written rather than from the
    /// moment it could actually reach `claude`.
    ///
    /// A no-op when no send is being awaited: there is no wait to restart.
    pub fn restamp_awaiting_echo(&mut self) {
        if matches!(self.turn, TurnState::AwaitingEcho { .. }) {
            self.awaiting_echo_since = Some(Instant::now());
        }
    }

    /// Record a move of Claude Code's own prompt queue that concerns `send_id`.
    ///
    /// A prompt typed while Claude Code is busy waits in that queue, for as
    /// long as the turn or the compaction before it takes, and is submitted
    /// from there without anyone typing it again. No echo is due until it is
    /// taken out, so the echo-deadline clock restarts at that point.
    ///
    /// Taking a prompt out does not say which one. If something else was ahead
    /// of the send, the clock merely starts early.
    ///
    /// A no-op unless `send_id` is the send being awaited.
    pub fn note_prompt_queue(&mut self, send_id: i64, place: PromptQueuePlace) {
        if !matches!(self.turn, TurnState::AwaitingEcho { send_id: awaited, .. } if awaited == send_id)
        {
            return;
        }
        match place {
            PromptQueuePlace::Waiting => self.awaited_in_prompt_queue = Some(place),
            // Someone else's prompt, or one already accounted for.
            _ if self.awaited_in_prompt_queue != Some(PromptQueuePlace::Waiting) => {}
            PromptQueuePlace::Taken => {
                self.awaited_in_prompt_queue = Some(place);
                self.restamp_awaiting_echo();
            }
            PromptQueuePlace::Removed => {
                self.awaited_in_prompt_queue = None;
                self.restamp_awaiting_echo();
            }
        }
    }

    /// Whether Claude Code has the awaited send: it is waiting in Claude Code's
    /// prompt queue, or was just taken out of it to be submitted.
    pub fn claude_has_awaited_send(&self) -> bool {
        self.awaited_in_prompt_queue.is_some()
    }

    /// Whether the current echo wait has lasted at least `deadline` as of `now`.
    pub fn awaited_echo_for(&self, now: Instant, deadline: Duration) -> bool {
        self.awaiting_echo_since
            .is_some_and(|since| now.duration_since(since) >= deadline)
    }

    /// The outstanding send whose echo deadline has passed as of `now`, if any
    /// — the watchdog's read half (the sweep feeds the id back as
    /// [`TurnInput::EchoDeadline`]).
    ///
    /// `now` is supplied by the caller rather than read here so the sweep is
    /// deterministic under test, exactly like the launch watchdog's
    /// `take_stale_pending`. Returns `None` unless a send is genuinely being
    /// awaited AND its wait has run past its deadline: `slash_command_deadline`
    /// for a slash-command send, `deadline` for any other.
    ///
    /// Two windows are never reported, because in neither has anything been
    /// typed that could have gone missing:
    ///
    /// - **Resuming**: the first prompt's keystrokes are deliberately *held*
    ///   (typing into a pane that is not yet accepting input would lose them).
    ///   The wait starts when the resume settles and the held prompt is
    ///   actually typed.
    /// - **A fresh spawn still launching or pending** (not yet bound): its
    ///   first prompt rides `claude`'s command line and is auto-submitted once
    ///   the TUI is ready, however long that takes. A launch that never becomes
    ///   ready is the pending-spawn deadline's to reap, not this one's — and
    ///   this one's recovery would be wrong here: the re-type duplicates a
    ///   prompt still on its way, and the `Escape` lands in whatever dialog
    ///   `claude` is showing. The wait starts at the bind.
    ///
    /// Both starts are [`Self::restamp_awaiting_echo`] call sites.
    ///
    /// Nor is a send that waits in Claude Code's own prompt queue
    /// ([`Self::note_prompt_queue`]): it is not lost, and the recovery's
    /// `Escape` would cancel the turn or the compaction it is waiting for.
    pub fn expired_echo_deadline(
        &self,
        now: Instant,
        deadline: Duration,
        slash_command_deadline: Duration,
    ) -> Option<i64> {
        if self.is_resuming()
            || self.is_launching_or_pending()
            || self.awaited_in_prompt_queue == Some(PromptQueuePlace::Waiting)
        {
            return None;
        }
        let TurnState::AwaitingEcho {
            send_id,
            slash_command,
        } = self.turn
        else {
            return None;
        };
        let deadline = if slash_command {
            slash_command_deadline
        } else {
            deadline
        };
        self.awaited_echo_for(now, deadline).then_some(send_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forget_turn_also_clears_the_pending_post_tool_use_agent_ids() {
        let mut runtime = SessionRuntime::default();
        // A nested `Agent` launch's id: recorded by the hook, but its
        // `tool_use_id` never appears in the parent's JSONL, so no
        // `SubagentIndicatorStarted` will ever drain it.
        runtime.record_pending_post_tool_use_agent_id("toolu_nested", "agent_1");

        runtime.forget_turn();

        assert_eq!(
            runtime.drain_pending_post_tool_use_agent_id("toolu_nested"),
            None,
            "session deletion drops the buffered agent ids with the running set"
        );
    }
}
