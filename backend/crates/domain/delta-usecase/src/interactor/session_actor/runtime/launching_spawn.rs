//! The accept→launch window: the state an actor holds between answering a
//! new-session send and its background launch preparation reporting back,
//! with the two transitions that open and close that window.

use std::time::Instant;

use crate::agent_settings_confirmation::AgentSettingsConfirmation;
use crate::pane_token::PaneToken;

use super::LaunchTarget;
use super::{PlannedWorktree, SessionRuntime};

/// An accepted session whose launch preparation is still running.
///
/// `POST /api/sends { new_session: true }` answers as soon as the session is
/// *accepted*: the row exists (listed as `spawning`), the first send is
/// recorded, and the response carries real ids. Everything expensive — the
/// worktree build, and then whatever standing the agent up costs for the chosen
/// provider (Claude: the trust seed, the settings file and `tmux new-session`;
/// an adapter-backed provider: `connect` plus `thread/start`) — happens
/// afterwards on a background task, which reports back through this actor's own
/// mailbox. This entry is what the actor holds in between: no agent exists yet,
/// so nothing can bind, but the session is emphatically not idle.
///
/// Both providers use this same window, so the accept→launch split is one
/// mechanism rather than two: what differs is only the per-provider tail
/// ([`LaunchTarget`]) and which checkpoint message the task posts back
/// ([`SessionInput::LaunchPrepared`] for a pane,
/// [`SessionInput::AdapterLaunchPrepared`] for an adapter).
///
/// For a **pane** launch the entry lasts until the launch's last step: the task
/// checks in once everything but the pane is in place, and the handler swaps
/// this entry for the [`PendingSpawn`] the launch's first hook binds — *before*
/// the pane is created, so no hook can arrive ahead of that record. For an
/// **adapter** launch there is no hook and no pending spawn: the checkpoint
/// handler binds the live adapter directly, so the entry is taken and never
/// replaced. A preparation that fails before its checkpoint never reaches
/// either swap and is rolled back from here instead, on `LaunchFinished`.
///
/// Its presence makes [`SessionRuntime::has_live_pane`] true (the session is
/// listed in the live group while it starts), keeps
/// [`SessionRuntime::is_empty`] false (the actor must stay alive to receive
/// the launch's outcome), and makes
/// [`SessionRuntime::is_launching_or_pending`] true (a plain send arriving now
/// is queued until the launch binds and a branch send is refused with
/// `session_spawning`, exactly as one arriving against a [`PendingSpawn`] is).
/// The watchdog drains deliberately do NOT see it: a
/// launch preparation has its own deadline on the task, and the bind deadline
/// only starts when the pane is about to exist.
///
/// [`SessionInput::LaunchPrepared`]: crate::interactor::session_actor::input::SessionInput::LaunchPrepared
/// [`SessionInput::AdapterLaunchPrepared`]: crate::interactor::session_actor::input::SessionInput::AdapterLaunchPrepared
/// [`PendingSpawn`]: super::PendingSpawn
#[derive(Debug, Clone)]
pub struct LaunchingSpawn {
    /// The launch's key: the Delta-minted tmux session name for a pane launch,
    /// and the session-derived, never-tmux-bound stand-in
    /// ([`PaneToken::for_adapter_launch`]) for an adapter launch. It is what
    /// pairs the task's reports with the entry they settle.
    pub token: PaneToken,
    /// The directory the agent will be launched in, as planned by the accept
    /// phase — the worktree path for a worktree spawn, the user-selected
    /// directory for a plain one. Also what the eager session row already
    /// stored as its `cwd`, which is why it is computed before the build rather
    /// than read back from it.
    pub workdir: String,
    /// The worktree still to build, when one was requested. `None` for a plain
    /// spawn, which has no git work left to do.
    pub worktree: Option<PlannedWorktree>,
    /// What the launch stands up once the worktree is in place — the one thing
    /// that differs between a pane-backed and an adapter-backed launch.
    pub target: LaunchTarget,
    /// When the send was accepted — the instant the REST response went out.
    ///
    /// Not a watchdog deadline (the launch task owns its own timeout): it is
    /// the stamp that lets the launch's log line report how long the
    /// preparation actually took, which is the number this whole split exists
    /// to keep out of the request.
    pub accepted_at: Instant,
    /// Whether [`Self::worktree`] is already built: set once a launch stopped
    /// after its build to wait for the user (see
    /// [`Self::awaiting_agent_settings`]), so the launch that goes on after the
    /// confirmation does not build it again.
    pub worktree_built: bool,
    /// What the session waits for the user to confirm before its agent
    /// starts, while it waits: the launch task built the worktree of one of
    /// Delta's own clones and found the branch changing agent configuration
    /// of its own (rule B' of the `launch_trust` lifecycle module). No task
    /// runs while this is set; a confirmation of its commit starts a new one,
    /// a refusal (or a close) ends the launch. `None` while the launch runs.
    pub awaiting_agent_settings: Option<AgentSettingsConfirmation>,
}

impl SessionRuntime {
    /// Record an accepted session whose launch preparation is now running in
    /// the background.
    pub fn start_launching(&mut self, launching: LaunchingSpawn) {
        debug_assert!(
            self.launching_spawn.is_none() && self.pending_spawn.is_none(),
            "a session id is minted per spawn, so at most one launch is ever in flight"
        );
        self.launching_spawn = Some(launching);
    }

    /// Take the in-flight launch back out if it carries this token — the launch
    /// task reaching its `LaunchPrepared` checkpoint, or reporting a failure it
    /// hit before that.
    ///
    /// Keyed by token so a late report from a launch that was already rolled
    /// back (or, defensively, from some other launch) cannot consume an
    /// unrelated entry. `None` means there is nothing left to finish: the caller
    /// abandons the launch (at the checkpoint) or treats the report as stale.
    pub fn take_launching_for_token(&mut self, token: &PaneToken) -> Option<LaunchingSpawn> {
        if self
            .launching_spawn
            .as_ref()
            .is_some_and(|l| &l.token == token)
        {
            return self.launching_spawn.take();
        }
        None
    }

    /// Take the in-flight launch back out whatever its token — the *explicit*
    /// cancellation path, where the caller is the user rather than the launch.
    ///
    /// [`SessionContext::close_session`] on a session that is still starting has
    /// no token to key on: it knows only the session, and the single launch that
    /// session can hold is by definition the one being cancelled. The launch
    /// task keeps running, which is safe precisely because the entry is gone:
    /// its checkpoint then answers [`LaunchApproval::Abandon`] (no pane is
    /// created, a connected adapter is dropped) and its `LaunchFinished` finds
    /// nothing left to settle.
    ///
    /// [`SessionContext::close_session`]: crate::interactor::session_actor::actor::SessionContext::close_session
    /// [`LaunchApproval::Abandon`]: crate::interactor::lifecycle::LaunchApproval::Abandon
    pub fn take_launching(&mut self) -> Option<LaunchingSpawn> {
        self.launching_spawn.take()
    }

    /// The in-flight launch carrying this token, to change in place — the
    /// launch task stopping to wait for the user's confirmation.
    pub fn launching_for_token_mut(&mut self, token: &PaneToken) -> Option<&mut LaunchingSpawn> {
        self.launching_spawn
            .as_mut()
            .filter(|launching| &launching.token == token)
    }

    /// The in-flight launch, when it waits for the user to confirm a branch's
    /// own agent settings, to change in place.
    pub fn launching_awaiting_agent_settings_mut(&mut self) -> Option<&mut LaunchingSpawn> {
        self.launching_spawn
            .as_mut()
            .filter(|launching| launching.awaiting_agent_settings.is_some())
    }

    /// Take the in-flight launch back out when it waits for the user to
    /// confirm a branch's own agent settings — the user refusing them.
    pub fn take_launching_awaiting_agent_settings(&mut self) -> Option<LaunchingSpawn> {
        if self
            .launching_spawn
            .as_ref()
            .is_some_and(|launching| launching.awaiting_agent_settings.is_some())
        {
            return self.launching_spawn.take();
        }
        None
    }

    /// What the session waits for the user to confirm, while it waits.
    pub fn awaited_agent_settings(&self) -> Option<&AgentSettingsConfirmation> {
        self.launching_spawn
            .as_ref()
            .and_then(|launching| launching.awaiting_agent_settings.as_ref())
    }

    /// The in-flight launch, for the test seams that read launch state back.
    #[cfg(test)]
    pub(crate) fn launching_spawn(&self) -> Option<&LaunchingSpawn> {
        self.launching_spawn.as_ref()
    }
}
