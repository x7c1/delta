//! An event the Interactor emits for the browser to render.

use delta_model::{DiscussionId, MessageUuid, SessionId, ThreadId};

use crate::agent::AgentFileChangeDetail;
use crate::agent_settings_confirmation::AgentSettingsConfirmation;

use super::{BoardChangeAuthor, StatusSnapshot};

/// An event the Interactor emits for the browser to render.
///
/// This is the domain view of the event: it carries no serialization
/// concerns. The JSON put on the WebSocket is defined by its wire twin
/// (`WireSessionEvent` in the `delta-wire` crate), which mirrors these
/// variants and owns the `kind`-tagged shape plus the generated TypeScript
/// bindings.
///
/// Only `PartialEq` (not `Eq`) is derived: [`Self::StatusUpdated`] carries a
/// [`StatusSnapshot`] with `f64` fields (percentages, cost), and `f64` does not
/// implement `Eq`. No code keys events by hash or stores them in a set, so
/// `PartialEq` is all the equality the events ever need (it backs `assert_eq!`
/// in tests).
#[derive(Debug, Clone, PartialEq)]
pub enum SessionEvent {
    /// The session was registered (first `UserPromptSubmit`).
    ///
    /// This doubles as the "opened" signal for a freshly-spawned session: a new
    /// spawn has no `session_id` until its first hook binds it, so its first
    /// liveness signal is this registration rather than a separate
    /// [`Self::SessionOpened`].
    SessionRegistered { session_id: SessionId },
    /// A known, previously-closed session became live again (resumed).
    ///
    /// Emitted when a session is reopened by id (e.g. `claude --resume`). A
    /// brand-new session never emits this — its first liveness signal is
    /// [`Self::SessionRegistered`]. Focus is purely client-side; this only says
    /// the session now has a live pane.
    SessionOpened { session_id: SessionId },
    /// An open session was closed: its pane was torn down but its data remains.
    SessionClosed {
        session_id: SessionId,
        /// The tmux session of the launch that ended, for a pane-backed
        /// (Claude) session; `None` when no pane was bound (an adapter-backed
        /// session, or a close of a session that was not open).
        ///
        /// Internal only: the wire twin does not carry it. The server withdraws
        /// the session's board credential only when this is the launch it was
        /// issued to (see [`BoardCredentialIssuer`](super::BoardCredentialIssuer)).
        pane_token: Option<String>,
    },
    /// A closed session was removed from Delta's list: its row and every row
    /// that hangs off it are gone, so the session no longer exists to be
    /// listed, focused or resumed.
    ///
    /// Deliberately not folded into [`Self::SessionClosed`]: closing *keeps*
    /// the session, while every client that hears this one has to drop the row
    /// rather than re-render it as closed. Only Delta's own rows go — the git
    /// worktree on disk and the agent's own transcript and state survive.
    SessionRemoved { session_id: SessionId },
    /// A held (`queued`) send was promoted to `dispatched` and its keystrokes
    /// typed: the session went idle and the send took its turn.
    ///
    /// Lets the browser refetch the open-send list the moment the
    /// queued→dispatched transition happens, instead of waiting for the next
    /// turn-lifecycle event.
    ///
    /// Pane-backed sessions only: an adapter-backed session (Codex) dispatches
    /// each send as it arrives, so it has no queued→dispatched transition to
    /// announce (see `docs/guides/api/sends.md` for the two dispatch paths).
    SendDispatched { session_id: SessionId, send_id: i64 },
    /// A dispatched send was returned to the queue, held for an explicit
    /// release, after nothing was ever heard about it twice running.
    ///
    /// A send's keystrokes go into the pane and Delta waits for the
    /// `UserPromptSubmit` they produce. When no prompt submission arrives at
    /// all — the paste was swallowed by a TUI modal, a human pressed Escape —
    /// the echo deadline expires and returns the send to `queued` to be
    /// re-typed on the next idle. The turn machine allows that retry once and
    /// then *parks* the send: the row goes back to `queued` with the hold
    /// marker (`SendStore::hold_send_for_release`), so it stays in the
    /// open-send list, is skipped by every automatic dispatch, and waits for
    /// the user to release it (typed once more) or cancel it — the same state
    /// the boot restore leaves an orphaned row in. The event is still sent
    /// because the queue row alone says "waiting" and not *why*: it is how the
    /// user learns the message was swallowed rather than merely slow.
    ///
    /// A prompt that *does* arrive consumes the outstanding send whatever text
    /// it reports, so a send Claude Code rewrote on echo is delivered, never
    /// parked. This event means silence, not a mismatch.
    ///
    /// Session-scoped, not thread-scoped: a message that could not be
    /// delivered is the user's problem wherever they happen to be looking.
    ///
    /// Fire-and-forget, like every event here: it is not replayed on
    /// reconnect. A browser that was disconnected when the park happened
    /// misses the explanation, but not the message — the held row is in the
    /// open-send list, so the next `GET /api/sessions/{id}/sends` refetch shows
    /// it with its Send and Cancel actions.
    ///
    /// Pane-backed sessions only: parking is the echo-correlation path's
    /// failure mode, and an adapter-backed session matches on the turn id its
    /// provider returns instead.
    SendParked {
        session_id: SessionId,
        send_id: i64,
        /// The composed message that could not be delivered, repeated here so
        /// a client can name it without a refetch. It is no longer the only
        /// copy — the held row carries it, and Delta's own browser renders
        /// that one — so the field is a convenience, not the recovery path.
        text: String,
    },
    /// A turn started: the turn machine went `InFlight`.
    ///
    /// On a pane-backed session the producer is the `UserPromptSubmit` hook,
    /// and it announces every prompt, whoever submitted it — a Delta send, a
    /// prompt typed into the pane, a background-task notification the harness
    /// injects after the previous turn's `Stop` — and again for a prompt
    /// submitted mid-turn (the browser's handling is idempotent). On an
    /// adapter-backed session, which has no prompt hook, the producer is the
    /// adapter's `turn/start` acknowledgement, once per turn. Either way a
    /// session that is not open still shows its turn running.
    ///
    /// `thread_id` is the thread that took the turn, so the browser can light
    /// the running indicator on that exact thread (main or a branch) rather
    /// than the session as a whole: the consumed send's own thread, or
    /// otherwise the one `SessionStore::in_progress_turn_thread` resolves —
    /// the same resolution [`Self::TurnCompleted`] uses, so the start and the
    /// end of a turn name the same thread.
    ///
    /// `send_id` names the send the prompt consumed, `None` when it consumed
    /// none; an adapter-backed turn always names its send. `matched_uuid` is
    /// the id the send row is matched with: on a pane-backed session the
    /// send's user line, known only when the prompt still reads as the send's
    /// own text and that line was already in the transcript when the hook ran
    /// (`None` otherwise); on an adapter-backed session the provider's turn id
    /// the row was matched with at the acknowledgement.
    TurnStarted {
        session_id: SessionId,
        send_id: Option<i64>,
        thread_id: ThreadId,
        matched_uuid: Option<MessageUuid>,
    },
    /// A prompt **consumed** no outstanding send. Usually the user typed
    /// straight into the pane; the other producer is the resume window, where
    /// the outstanding send's keystrokes are still held and so cannot be what
    /// submitted. A send whose echo came back mangled does NOT land here:
    /// consumption is positional, so that prompt is still its send's. The turn
    /// itself is announced by [`Self::TurnStarted`] in both cases; for a
    /// prompt that lands here it goes out alongside this event.
    ///
    /// Pane-backed sessions only: an adapter-backed session has no pane to
    /// type into and no prompt hook to fire.
    ExternalInput {
        session_id: SessionId,
        prompt: String,
    },
    /// A response completed.
    ///
    /// `thread_id` is the thread whose in-flight turn just ended, recovered
    /// (via `SessionStore::in_progress_turn_thread`) before the turn machine
    /// clears the in-flight send, so the browser clears the running indicator —
    /// and bumps the unread badge when the thread is not focused — on the exact
    /// thread that ran. `None` only for the degenerate case of a `Stop` on a
    /// session Delta never registered (no thread exists to resolve); a real
    /// turn always carries its thread.
    TurnCompleted {
        session_id: SessionId,
        thread_id: Option<ThreadId>,
        stop_reason: Option<String>,
    },
    /// The in-flight turn was interrupted by the user (Escape / Ctrl-C).
    ///
    /// Detected from the transcript itself rather than a hook: when the user
    /// interrupts, Claude's `Stop` hook does not fire, so [`Self::TurnCompleted`]
    /// is never emitted and the optimistic "open send" chip would stay
    /// "in progress" forever. The transcript tail instead sees a discrete
    /// `[Request interrupted by user...]` user line and emits this event, which
    /// clears the stuck send hook-independently (same delivery path as
    /// [`Self::PermissionResolved`]).
    ///
    /// `thread_id` is the thread whose in-flight turn was interrupted, recovered
    /// the same way [`Self::TurnCompleted`] recovers its thread, so the browser
    /// clears the running indicator on the exact thread that was interrupted.
    /// `None` only when no thread is resolvable (a degenerate signal for a
    /// session with no in-flight turn); a real interrupt always carries it.
    ///
    /// It also ends the degenerate turn of a slash command Claude Code ran
    /// client-side, which fires no `Stop` either: when the transcript records
    /// the command's own line (Claude Code up to 2.1.285), and when a
    /// slash-command send's echo deadline passes in silence (2.1.286+, which
    /// records nothing for a local command).
    TurnInterrupted {
        session_id: SessionId,
        thread_id: Option<ThreadId>,
    },
    /// The transcript grew between hooks (continuous tail).
    ///
    /// Emitted by the background poll when new lines were ingested, so the
    /// browser refetches the affected threads. Unlike [`Self::TurnCompleted`]
    /// and [`Self::ExternalInput`], this carries no turn semantics and must not
    /// mutate the open-send FIFO or unread badges — it is a pure
    /// "refetch these threads" signal. `thread_ids` are the distinct threads of
    /// the newly-ingested messages.
    TranscriptUpdated {
        session_id: SessionId,
        thread_ids: Vec<ThreadId>,
    },
    /// A tool permission prompt is imminent.
    PermissionRequested {
        session_id: SessionId,
        request_id: i64,
        tool_name: String,
        /// The tool input, serialized as JSON text, so the notice can show
        /// what the tool is about to do (e.g. the command a `Bash` call runs)
        /// next to its Allow/Deny buttons.
        tool_input_json: String,
        /// What allowing the request would do to files on disk, when the
        /// provider stated it before asking — the paths, how each changes, the
        /// diffs, and the provider's own reason.
        ///
        /// `None` whenever nothing is known (every request that is not a file
        /// change, and a file change whose detail the adapter could not
        /// correlate); the notice then renders from `tool_input_json` alone,
        /// exactly as it did before this field existed.
        file_change: Option<AgentFileChangeDetail>,
        /// A directory the request also asks to be allowed to write under for
        /// the rest of the session, when the provider asked for one. `None`
        /// when it asked for no such root.
        ///
        /// Carried beside `file_change` rather than inside it: it is the
        /// broader of the two asks (a standing permission over a whole tree,
        /// not the files this one request lists) and it survives a correlation
        /// that failed, so the notice can state it either way.
        grant_root: Option<String>,
    },
    /// Claude Code's built-in `AskUserQuestion` tool is presenting a
    /// multiple-choice question, so the user must pick an option in the TUI.
    ///
    /// Driven off the `PreToolUse` hook (which records the request row carrying
    /// the `tool_use_id`), so the same `tool_result` → `PermissionResolved`
    /// path that clears a permission notice also clears this one once the user
    /// answers. `request_id` is that `PreToolUse` row id; `tool_input_json` is
    /// the raw `{"questions":[…]}` payload the browser parses to render the
    /// question card.
    ///
    /// Unlike a permission request, this carries no Allow/Deny: a hook cannot
    /// return the selected answer, so Delta only surfaces the question — the
    /// answer is given in the TUI. The assistant's preamble text is *not*
    /// available here: Claude flushes it to the transcript only after the user
    /// answers.
    ///
    /// `thread_id` is the in-flight turn's thread, so the browser only shows
    /// the question card on the thread it belongs to — recovered the same way
    /// the streaming preview ([`Self::AssistantStreaming`]) recovers its thread.
    QuestionAsked {
        session_id: SessionId,
        request_id: i64,
        thread_id: ThreadId,
        tool_input_json: String,
    },
    /// A previously-requested tool permission was resolved.
    ///
    /// Emitted when the browser decides via
    /// `POST /api/permissions/{id}/decision`, or when the `tool_result`
    /// correlated with an open [`Self::PermissionRequested`] is ingested. An
    /// auto-approved tool resolves almost immediately (the result lands right
    /// away), so the browser clears the notice promptly; a genuine TUI prompt
    /// yields no result until the human answers (there or in the browser), so
    /// the notice persists until then.
    PermissionResolved {
        session_id: SessionId,
        request_id: i64,
    },
    /// A freshly-spawned session's pane is up: its launch preparation finished,
    /// the tmux session exists and the agent is running in it — but nothing has
    /// bound it yet (no first `UserPromptSubmit`/`SessionStart` has arrived).
    ///
    /// This is the middle of the three states a starting session passes through,
    /// and the only one the browser could not otherwise see. Between the accept
    /// and the bind the row reads `spawning` either way, yet what the user can
    /// do differs completely: while the launch is still being prepared there is
    /// nothing to attach to, and once the pane exists the embedded terminal is
    /// the only way to reach it — which is exactly what a launch that stops on
    /// an interactive prompt (Claude Code's workspace-trust dialog) needs, since
    /// no hook fires until somebody answers it.
    ///
    /// Pane-backed (Claude) launches only: an adapter-backed (Codex) launch has
    /// no pane to attach to, and its bind is the launch's own last step, so it
    /// has no such window at all.
    ///
    /// Fire-and-forget, like every event here. A client that misses it (a
    /// reload mid-launch) simply does not offer the terminal until the session
    /// binds, which is what it did before this event existed.
    SpawnPaneReady {
        /// The Delta-minted session id whose pane came up.
        session_id: SessionId,
        /// The tmux session backing it, named as [`Self::SpawnFailed`] names it
        /// so a client sees the same token whichever way the launch ends up.
        pane_token: String,
    },
    /// A freshly-spawned session never came up: its launch preparation failed,
    /// its launch ended (or never got far enough) before it ever registered via
    /// its first `UserPromptSubmit`, or the user closed it while it was still
    /// starting — so it never bound to a live session.
    ///
    /// A new spawn is fire-and-forget — the send is accepted, the launch is
    /// prepared in the background, and the only thing that registers/binds the
    /// pane is the first `UserPromptSubmit` hook. If that preparation fails, or
    /// `claude` crashes, exits, or hangs on auth before the hook ever fires,
    /// nothing would otherwise time the dangling spawn out and the UI is stuck
    /// "pending" forever with no error. This event is the "it is not coming up"
    /// signal, with four producers: the background launch preparation (a failed
    /// `git worktree add`, a remote branch that does not exist, a tmux failure,
    /// an adapter that would not connect or start a thread), the `SessionEnd`
    /// hook (the launch exited while still unbound — the immediate case), the
    /// watchdog reaper (the spawn outlived its bind deadline), and the explicit
    /// close of a still-starting session (`POST /api/sessions/{id}/close`,
    /// which cancels the launch — the one producer the user asked for, so it
    /// is the only one that sets `cancelled`).
    ///
    /// It is emitted for **every** provider: an adapter-backed (Codex) launch
    /// is accepted and prepared in the background exactly like a Claude one, so
    /// its failures reach the browser here rather than as a `5xx` body.
    ///
    /// The session row is **kept**, marked `failed` with this `reason`, so this
    /// event announces a state change rather than a disappearance: the browser
    /// refreshes the session list and the session's own open sends, and the
    /// failed session's screen reads both from the server. Nothing the user
    /// wrote has to ride out on the event, because nothing holding it is being
    /// deleted.
    SpawnFailed {
        /// The Delta-minted session id: which session just became `failed`, and
        /// the key the browser matches its tracked spawn on.
        session_id: SessionId,
        /// The tmux session that was torn down, for a pane-backed (Claude)
        /// launch. `None` for an adapter-backed one, which never had a pane —
        /// so there is no name to report and none was ever given to tmux.
        pane_token: Option<String>,
        /// Why the launch failed, when Delta can name the cause: the launch
        /// preparation's own error text, or — for a spawn the watchdog reaped —
        /// the deadline it missed plus whatever its pane was still showing.
        /// `None` only where even that is unavailable: a launch that exited
        /// (the `SessionEnd` hook) and a resume that never became ready say
        /// nothing about why, and have no pane left to ask.
        ///
        /// A preparation failure used to be the REST response's error body.
        /// Now that the send is accepted before the launch runs, the failure
        /// reaches the user through the row instead: the same text is persisted
        /// on the session (`session.failure_reason`) by the cleanup that marks
        /// it `failed`, and the failed session's own screen reads it from
        /// there, so it survives a reload. It rides on the event too, for the
        /// snackbar a browser raises when the failure names a session it never
        /// tracked.
        reason: Option<String>,
        /// Whether the user asked for this: `true` only for the explicit close
        /// of a still-starting session, `false` for the three producers that
        /// report a launch which broke on its own.
        ///
        /// Every other field looks the same either way, and `reason` is prose
        /// to display rather than a key to match on, so this is what lets the
        /// browser present a requested cancel neutrally instead of as a
        /// failure.
        cancelled: bool,
    },
    /// A session still starting stopped before its agent, to wait for the
    /// user: it works in a worktree of one of Delta's own clones, on a branch
    /// that changes agent configuration of its own (compared from its merge
    /// base with the default branch), and Claude Code's trust is not
    /// pre-accepted for it until the user confirms that commit
    /// (`POST /api/sessions/{id}/agent-settings/confirm`) — or refuses it,
    /// which fails the session.
    ///
    /// Emitted once, on the async seam, when the launch stops. The session
    /// stays `spawning` meanwhile, and its session-list row carries the same
    /// confirmation, which is what a client that missed this (a reload) reads.
    AgentSettingsConfirmationRequired {
        /// The session that waits.
        session_id: SessionId,
        /// The branch, the commit to confirm, and the diff to show.
        confirmation: AgentSettingsConfirmation,
    },
    /// How far the clone a **preparing** session waits for has got: the
    /// session was started from a repository Delta had no clone of, and Delta
    /// is cloning it into its home before launching the agent.
    ///
    /// One event per waiting session (two sessions waiting for the same clone
    /// each hear it), throttled to a few a second. Fire-and-forget and never
    /// persisted: the session's own state (`preparing` until the clone is ready
    /// and the launch starts) is what a client reads after a reload.
    PreparationProgress {
        /// The preparing session the clone is for.
        session_id: SessionId,
        /// The repository being cloned: its owner…
        repo_owner: String,
        /// …and its name.
        repo_name: String,
        /// The phase git is in, as git names it (`Receiving objects`, …).
        phase: String,
        /// How far through `phase`, in percent, when git reports one.
        percent: Option<u8>,
    },
    /// A **preparing** session left `preparing`: the clone it waited for is
    /// in place and its launch was accepted, so the session reads `spawning`
    /// from here on (its worktree is cut off the clone, then its agent starts)
    /// and the clone's [`Self::PreparationProgress`] has nothing more to say.
    ///
    /// Emitted once, on the async seam, when the launch writes the session's
    /// row. A preparation that ends any other way (the clone failed, the
    /// launch was refused, the session was closed) is a
    /// [`Self::SpawnFailed`] instead. Fire-and-forget: the session's status is
    /// what a client that missed it reads.
    PreparationFinished {
        /// The session that stopped waiting for its clone.
        session_id: SessionId,
    },
    /// A chunk of the in-flight turn's assistant message, delivered live while
    /// the turn is still generating.
    ///
    /// Claude Code's `MessageDisplay` hook fires repeatedly during generation,
    /// before the transcript JSONL is flushed, so this carries the visible
    /// assistant text as it appears — a provisional live preview of the
    /// in-flight turn's reply. The chunks share one `message_id` and arrive at
    /// increasing `index` (the client accumulates them); only the last has
    /// `final == true`.
    ///
    /// This is NOT persisted: the transcript stays the source of truth. The
    /// hook's ids do not match any transcript id, so the preview cannot be
    /// id-joined to the persisted message; instead it is attributed to the
    /// in-flight turn's thread and dropped per turn — once the turn ends
    /// ([`Self::TurnCompleted`] / [`Self::TurnInterrupted`]) the persisted
    /// assistant message, ingested by the normal transcript sync, takes over.
    AssistantStreaming {
        session_id: SessionId,
        thread_id: ThreadId,
        /// The display message these chunks belong to (the hook's own id; not a
        /// transcript id).
        message_id: String,
        index: u32,
        final_: bool,
        delta: String,
    },
    /// A subagent started running: an `Agent`/`Task` tool call the model made
    /// inside a turn (the historical and current names for the same tool), or
    /// the background agent Claude Code forks for a slash command's skill,
    /// which arrives with NO turn in flight at all — so a consumer must not
    /// scope the entry to the current turn.
    ///
    /// A subagent runs in its own transcript that Delta never tails, so the
    /// main conversation pane shows nothing while it works — this event is the
    /// only live signal that one is running. Both kinds are detected by folding
    /// the PARENT session's transcript — an `Agent`/`Task` `tool_use` block, or
    /// a `<forked-skill-launch>` element on a `local_command` line — not from a
    /// hook: a nested subagent's `tool_use` is written to the subagent's own
    /// JSONL, so it can never light the parent's indicator, and a forked skill
    /// fires no hook for its launch at all. `PreToolUse(Agent)` only forces an
    /// immediate sync so the indicator lights without waiting for the ambient
    /// tail. Correlated to its [`Self::SubagentFinished`] by `tool_use_id`.
    ///
    /// The [`Self::SubagentStarted::background`] flag distinguishes the two
    /// lifecycles. A FOREGROUND (synchronous) subagent finishes when its
    /// matching `PostToolUse(Agent)` fires. A BACKGROUND subagent
    /// (`run_in_background: true`, and always so for a forked skill) returns
    /// immediately at launch — its `PostToolUse` does NOT finish it, and a
    /// forked skill fires none — and finishes only when its completion
    /// `<task-notification>` is folded during transcript sync.
    SubagentStarted {
        session_id: SessionId,
        /// The thread that launched the subagent: the thread the fold attributed
        /// the launch line to — the launching turn's thread for a tool call, and
        /// for a forked skill the thread its local command was attributed to
        /// (that command is already a finished turn). A BACKGROUND subagent
        /// outlives its launching turn, so the browser needs the thread to keep
        /// that thread's running indicator lit (and its unread badge suppressed)
        /// until the subagent finishes — not just for the duration of the turn.
        /// The matching [`Self::SubagentFinished`] carries no thread; the
        /// browser maps the `tool_use_id` back to this entry's thread.
        thread_id: ThreadId,
        /// The launch's correlation key: the `tool_use_id` of the `Agent`/`Task`
        /// call, or the synthetic `forked-skill:<agentId>` minted for a forked
        /// skill, which makes no tool call.
        tool_use_id: String,
        /// The subagent type (e.g. `general-purpose`), a forked skill's skill
        /// name, or `None` if the launch carried neither.
        subagent_type: Option<String>,
        /// The short task description, if the launch carried one, for display.
        description: Option<String>,
        /// Whether the launch runs in the background — `run_in_background: true`
        /// for a tool call, and always true for a forked skill. A background
        /// subagent outlives the launching turn and is finished by its
        /// completion notification, not by its immediate `PostToolUse`.
        background: bool,
    },
    /// A subagent finished running.
    ///
    /// For a FOREGROUND subagent, detected from the main session's `PostToolUse`
    /// hook with `tool_name` in `{Agent, Task}`. For a BACKGROUND subagent — a
    /// `run_in_background: true` tool call, or a forked skill — it is emitted
    /// when the completion `<task-notification>` is folded during transcript
    /// sync (`Effect::SubagentCompleted`), or by the process-gone sweep if the
    /// session ends before that notification can be folded (see
    /// `sweep_running_subagents`). Either way it is correlated to its
    /// [`Self::SubagentStarted`] by `tool_use_id`; a finish for an id that was
    /// never tracked (or was already cleared at turn end) is a no-op and emits
    /// nothing.
    SubagentFinished {
        session_id: SessionId,
        tool_use_id: String,
    },
    /// The latest usage snapshot observed for a session: selected model,
    /// context-window occupancy, the account's rate-limit windows, and cost.
    ///
    /// Provider-neutral, and produced by whichever edge the provider exposes:
    /// Claude's `statusLine` command (injected into the session settings, which
    /// Claude Code invokes on every refresh and which `curl`s the JSON back to
    /// the server), and Codex's pushed `thread/tokenUsage/updated` /
    /// `account/rateLimits/updated` notifications, translated by its adapter.
    /// None of this data is in a Claude transcript, and none of it is persisted
    /// for either provider, so this event is the only way the browser learns it.
    ///
    /// Because these refresh frequently, this is a "latest value" keyed by
    /// `session_id`, not an append: each snapshot supersedes the last. It
    /// carries no turn or thread semantics and mutates no server state.
    ///
    /// A snapshot need not be complete: a provider that reports token usage and
    /// account limits on separate frames emits one event per frame, each
    /// carrying only what that frame said (see [`StatusSnapshot::rate_limits`]
    /// for how "said nothing" is distinguished from "said there are none").
    StatusUpdated {
        session_id: SessionId,
        snapshot: StatusSnapshot,
    },
    /// A board in the session's working directory was written through Delta:
    /// created or changed by the agent through the board API (`/board/*`), or
    /// changed by a person through the browser's board endpoints (`/api/*`).
    ///
    /// Sent after the file is written and its lock released, for the session
    /// the request acted for (the one its board token was minted for, or the
    /// one the browser named) — not for other sessions that share the working
    /// directory — and only for a write that succeeded. A board changed from
    /// outside Delta (a branch switch, a pull, an editor) sends nothing: Delta
    /// does not watch the file system, and the pane showing a board catches
    /// such a change by revalidating it with its revision.
    BoardChanged {
        session_id: SessionId,
        /// The board's path, relative to the session's working directory, as
        /// the request named it.
        path: String,
        /// The revision of the file as written: a hex digest of its bytes, the
        /// same value a read of the board answers.
        revision: String,
        /// Who made the change: the agent or a person.
        author: BoardChangeAuthor,
    },
    /// A board file in the session's working directory was deleted through
    /// Delta: by the agent through the board API (`/board/*`) or by a person
    /// through the browser's board endpoints (`/api/*`).
    ///
    /// Sent after the file is removed and its lock released, for the session
    /// the request acted for, and only for a delete that succeeded. Only the
    /// file goes: what the store keeps by the board's id (its
    /// discussions, layout and change log) stays, so restoring the file brings
    /// them back. A board removed from outside Delta sends nothing, as with
    /// [`SessionEvent::BoardChanged`].
    BoardDeleted {
        session_id: SessionId,
        /// The board's path, relative to the session's working directory, as
        /// the request named it.
        path: String,
        /// Who deleted it: the agent or a person.
        author: BoardChangeAuthor,
    },
    /// A discussion on a board was written to through Delta: a comment
    /// was added (a discussion started, or a reply) by the agent through the
    /// board API (`/board/*`) or by a person through the browser's endpoints
    /// (`/api/*`), or the person marked the discussion read, resolved it or
    /// reopened it.
    ///
    /// Sent after the store took the write, for the session the request acted
    /// for (the one its board token was minted for, or the one the browser
    /// named), and only for a write that succeeded. A discussion is kept by the
    /// board's id, so every session showing the board can read the change,
    /// but only that session is told.
    BoardCommentsChanged {
        session_id: SessionId,
        /// The board's path, relative to the session's working directory, as
        /// the request named it.
        path: String,
        /// The discussion written to.
        discussion_id: DiscussionId,
    },
    /// An asynchronous repository clone finished successfully: the clone the
    /// browser asked for with `POST /api/repositories/clone` now exists at
    /// `destination_path`.
    ///
    /// **Not session-scoped** — the only event family here that is not. Cloning
    /// a repository is a workspace-level command with no session behind it, and
    /// the browser still needs the answer because the job outlives the `202` its
    /// request got. A client keys it by the repository the request named
    /// (`repo_owner`/`repo_name`) and refetches the PR list and the repository
    /// list, whose `has_local_clone` / clone rows this flips.
    ///
    /// Fire-and-forget like every event here, and the job registry behind it is
    /// in-memory only: a client that misses this learns nothing about the clone
    /// until it refetches, and a server restart forgets the job outright.
    RepositoryCloneCompleted {
        repo_owner: String,
        repo_name: String,
        /// The registered clone root the destination sits in — echoed back so a
        /// client that offered a choice of roots can tell which one it went to.
        clone_root: String,
        /// `<clone_root>/<repo_name>`: the finished working tree. The clone is
        /// renamed onto this path atomically, so this path existing means the
        /// clone is complete, never half-written.
        destination_path: String,
    },
    /// An asynchronous repository clone failed. Same shape and delivery
    /// semantics as [`Self::RepositoryCloneCompleted`], plus the reason.
    ///
    /// `destination_path` does NOT exist when this arrives — the clone is
    /// assembled in a temporary sibling directory that is removed on failure —
    /// so a retry is simply the same request again.
    RepositoryCloneFailed {
        repo_owner: String,
        repo_name: String,
        clone_root: String,
        destination_path: String,
        /// Why the clone failed, as the `gh` invocation reported it. Shown to
        /// the user verbatim: "no such repository" and "no network" call for
        /// different reactions, and only the message distinguishes them.
        message: String,
    },
}
