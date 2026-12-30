//! A stored session annotated with its live (open) state for the session list.

use delta_model::{Session, Thread, ThreadId};

use crate::agent_settings_confirmation::AgentSettingsConfirmation;
use crate::turn::TurnState;
use crate::RunningSubagent;

/// A stored session plus the runtime facts the browser needs to render it.
///
/// `list_sessions_page` returns these so the navigator can show every
/// conversation Delta knows — whether or not it currently has a live pane — and
/// route into each one. Open/closed is process-runtime state from the registry,
/// not a persisted column, so it is computed per call rather than read off
/// `session`. That same runtime state drives the list's open-first ordering:
/// every live session leads — including a spawn in flight, which still reports
/// `open: false` — in the order they were opened, oldest first (so a session
/// just started or resumed comes last among them), then the closed ones,
/// most-recently-active first.
#[derive(Debug, Clone)]
pub struct SessionListing {
    /// The persisted session record.
    pub session: Session,
    /// Whether the session currently has a live pane (is resumable into without
    /// a `--resume`). A closed session still appears, just with `open: false`.
    pub open: bool,
    /// Whether the session holds a pane a terminal may attach to that nothing
    /// has bound yet — a launch whose tmux pane is up while its first hook has
    /// not arrived.
    ///
    /// That window is when a launch may be sitting on an interactive prompt
    /// only a human can answer (Claude Code's workspace-trust dialog), so the
    /// browser has to be able to open the terminal on it. Carrying it on the
    /// row rather than only announcing it once (`spawn_pane_ready`) is what
    /// lets a browser that was not listening — a reload mid-launch, a second
    /// tab — still find out.
    ///
    /// Read off the same pane the PTY bridge resolves against, so an attach
    /// while it is `true` succeeds. Mutually exclusive with `open`, which is
    /// what carries the pane once binding ends this window — `false` here is
    /// not "no pane".
    pub pane_starting: bool,
    /// Whether the session is open on a pane Delta re-adopted after a restart
    /// whose agent still holds hook URLs this server no longer answers on (the
    /// hook endpoint changed between the two runs). Its output still reaches
    /// the browser through the transcript and its terminal still attaches, but
    /// nothing the agent's hooks report — prompt echoes, turn ends, permission
    /// dialogs — arrives, so the browser shows a notice: use the terminal, or
    /// close the session and send again, which resumes it with fresh settings.
    /// Always `false` for a session that is not open.
    pub hooks_unreachable: bool,
    /// What the session waits for the user to confirm before its agent
    /// starts — the agent settings its branch changes, in a worktree of one of
    /// Delta's own clones — while it waits (it is `spawning` then). Carried on
    /// the row so a browser that missed the
    /// `agent_settings_confirmation_required` event can still ask. `None`
    /// otherwise.
    pub agent_settings_confirmation: Option<AgentSettingsConfirmation>,
    /// The id of the session's trunk (`main`) thread, for drilling in.
    pub main_thread_id: ThreadId,
    /// Every thread of the session — the trunk and its branches — ascending
    /// `id`, the order [`ThreadStore::list_threads`] returns them in. Carried
    /// on the row so the navigator can draw a session's thread tree without a
    /// request per row.
    ///
    /// [`ThreadStore::list_threads`]: crate::ports::ThreadStore::list_threads
    pub threads: Vec<Thread>,
    /// The timestamp of the session's most recent message (ISO-8601 UTC), or
    /// `None` when the session has no messages yet. Read from the denormalized
    /// `session.last_activity_at` column (maintained on every message upsert),
    /// so the session list orders within each open/closed group by it without
    /// recomputing recency per row.
    pub last_activity_at: Option<String>,
    /// The session's turn phase, as its actor holds it — the same fact the
    /// sends envelope reports as `turn`. Carried on the row so a browser that
    /// starts from nothing (a reload, or a reconnect that dropped its
    /// event-built running flags) can light every running session's spinner
    /// from the list alone, not only the one it has open. A session that is
    /// not live is idle by definition (it has no actor holding a turn).
    pub turn: TurnState,
    /// The thread the in-flight turn runs on, resolved by
    /// [`SessionStore::in_progress_turn_thread`] exactly as the sends envelope
    /// and the turn events resolve it, so all three name the same thread.
    /// `None` while idle.
    ///
    /// [`SessionStore::in_progress_turn_thread`]: crate::ports::SessionStore::in_progress_turn_thread
    pub in_progress_thread: Option<ThreadId>,
    /// The subagents currently running in the session, oldest first — the
    /// sends envelope's `running_subagents`, carried here for the same reason
    /// as `turn`. Empty for a session that is not live.
    pub running_subagents: Vec<RunningSubagent>,
}
