//! The background half of a fresh spawn: everything between accepting a
//! new-session send and having a live agent.
//!
//! `POST /api/sends { new_session: true }` used to block for the whole launch.
//! On a large repository that is seconds to tens of seconds of a disabled
//! composer and a browser that cannot switch to the session it just created,
//! because the worktree build (`git fetch` + `git worktree add`, a full
//! checkout) sits inside the request. So the request now only *accepts* the
//! session — see [`spawn_fresh`](super::spawn_fresh) and
//! [`adapter_session`](super::adapter_session) —
//! and this module performs the rest on a `tokio::spawn`ed task, reporting back
//! through the session actor's own mailbox: a mid-launch checkpoint, then
//! [`SessionInput::LaunchFinished`] with the outcome.
//!
//! This shell is **shared by both providers**, and is the reason the split is
//! one mechanism rather than two: one deadline
//! ([`LaunchConfig::launch_prep_deadline`]), one in-flight count, one
//! `LaunchFinished` rollback. Only the tail differs
//! ([`LaunchTarget`]) — Claude seeds trust, writes its settings file and
//! creates a tmux pane (checkpointing on [`SessionInput::LaunchPrepared`] just
//! before it), while an adapter-backed provider connects and starts a thread
//! (checkpointing on [`SessionInput::AdapterLaunchPrepared`] with the live
//! connection). The worktree build in front of both is shared outright.
//!
//! The task never touches runtime state: it holds a
//! [`WeakUnboundedSender`](mpsc::WeakUnboundedSender) and an `Arc` of the core
//! and nothing else, exactly like the Codex event pump
//! ([`spawn_agent_event_pump`](crate::interactor::agent_event::spawn_agent_event_pump)).
//! Every mutation stays on the actor, in mailbox order, in the checkpoint
//! handlers ([`record_launched_pane`](super::record_launched_pane),
//! [`adapter_launch`](super::adapter_launch)) and the `LaunchFinished` one
//! ([`finish_launch`](super::finish_launch)).
//!
//! [`LaunchConfig::launch_prep_deadline`]: crate::launch_config::LaunchConfig::launch_prep_deadline
//! [`SessionInput::AdapterLaunchPrepared`]: crate::interactor::session_actor::input::SessionInput::AdapterLaunchPrepared

use std::sync::Arc;

use delta_model::SessionId;
use tokio::sync::{mpsc, oneshot};

use crate::agent_settings_confirmation::AgentSettingsConfirmation;
use crate::error::{Error, Result};
use crate::interactor::session_actor::input::SessionInput;
use crate::interactor::session_actor::runtime::{LaunchTarget, LaunchingSpawn, PaneLaunch};
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};

use super::LaunchApproval;

/// How far a launch preparation that did not fail got.
#[derive(Debug)]
enum LaunchProgress {
    /// The agent was started (or the launch was abandoned at its checkpoint,
    /// which leaves nothing to report either).
    Launched,
    /// The worktree is built, and the session waits for the user to confirm
    /// the agent settings its branch changes before the agent starts (rule B'
    /// of the `launch_trust` module). Reported on
    /// [`SessionInput::LaunchAwaitsAgentSettings`]; a confirmation starts a new
    /// preparation, which skips the build.
    AwaitingAgentSettings(AgentSettingsConfirmation),
}

/// Run an accepted session's launch preparation on a background task and post
/// its outcome back to the session's actor.
///
/// Fire-and-forget by design: the REST caller already has its `201`, so a
/// failure here is reported as a [`SessionEvent::SpawnFailed`] event rather
/// than returned to anyone. If the actor is gone by the time the task finishes
/// (the interactor is shutting down), the report is dropped silently — there is
/// no state left to correct.
///
/// [`SessionEvent::SpawnFailed`]: crate::ports::SessionEvent::SpawnFailed
pub(in crate::interactor) fn spawn_launch_preparation<T, X, S, W, G>(
    core: Arc<InteractorCore<T, X, S, W, G>>,
    self_sender: mpsc::WeakUnboundedSender<SessionInput>,
    session_id: SessionId,
    launching: LaunchingSpawn,
) where
    T: TmuxDriver + 'static,
    X: Transcript + 'static,
    S: SessionStore + 'static,
    W: Workspace + 'static,
    G: GitWorktree + 'static,
{
    // Counted before the task starts, so a test that awaits the launch straight
    // after the accepting request returned already sees this one in flight.
    #[cfg(test)]
    core.launches_in_flight
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    tokio::spawn(async move {
        let token = launching.token.clone();
        let deadline = core.launch.launch_prep_deadline;
        let outcome = match tokio::time::timeout(
            deadline,
            core.prepare_launch(&session_id, &launching, &self_sender),
        )
        .await
        {
            Ok(outcome) => outcome,
            Err(_) => Err(Error::LaunchPreparationTimedOut(format!(
                "the launch preparation for {} did not finish within {deadline:?}",
                launching.workdir,
            ))),
        };
        if let Some(sender) = self_sender.upgrade() {
            let report = match outcome {
                Ok(LaunchProgress::AwaitingAgentSettings(confirmation)) => {
                    SessionInput::LaunchAwaitsAgentSettings {
                        token,
                        confirmation,
                    }
                }
                outcome => SessionInput::LaunchFinished {
                    token,
                    outcome: outcome.map(|_| ()),
                },
            };
            let _ = sender.send(report);
        }
        #[cfg(test)]
        core.launches_in_flight
            .fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    });
}

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Prepare and launch an accepted session: the shared worktree build, when
    /// one was requested, then the chosen provider's tail.
    ///
    /// The build comes first for both providers and must land on the path the
    /// accept phase planned — that path is already stored as the session's
    /// `cwd` — so a mismatch fails the launch
    /// ([`Error::WorktreeLandedElsewhere`]) rather than starting the agent in a
    /// directory that was never created. See that variant for the one start
    /// point that can diverge and why no repair is available.
    ///
    /// Any failure aborts the rest: the caller rolls the eager row back, so a
    /// half-prepared launch leaves nothing behind but the (side-effect-free)
    /// launch key and, for a failure after the build, a worktree that a retry
    /// reuses.
    ///
    /// A launch that goes on after the user confirmed a branch's agent
    /// settings ([`LaunchingSpawn::worktree_built`]) skips the build: the
    /// worktree is the one the confirmation was shown for.
    async fn prepare_launch(
        &self,
        session_id: &SessionId,
        launching: &LaunchingSpawn,
        self_sender: &mpsc::WeakUnboundedSender<SessionInput>,
    ) -> Result<LaunchProgress> {
        if let Some(worktree) = launching
            .worktree
            .as_ref()
            .filter(|_| !launching.worktree_built)
        {
            let built = self
                .resolve_worktree_launch_dir(
                    session_id,
                    &worktree.repo_root,
                    worktree.repository_display_name.as_deref(),
                    worktree.spec.clone(),
                )
                .await?;
            if built != launching.workdir {
                return Err(Error::WorktreeLandedElsewhere {
                    branch: worktree.branch.clone(),
                    planned: launching.workdir.clone(),
                    built,
                });
            }
        }
        match &launching.target {
            LaunchTarget::Pane(pane) => {
                self.prepare_pane_launch(session_id, launching, pane, self_sender)
                    .await
            }
            LaunchTarget::Adapter(spec) => self
                .prepare_adapter_launch(session_id, launching, spec, self_sender)
                .await
                .map(|()| LaunchProgress::Launched),
        }
    }

    /// The Claude tail of a launch, once the worktree is in place.
    ///
    /// 0. Confirm the launch directory exists ([`Error::LaunchDirMissing`]
    ///    otherwise), since tmux would start the pane in the home directory.
    /// 1. Pre-accept Claude Code's workspace-trust dialog for the launch
    ///    directory where the launch-trust rule allows it (see the
    ///    `launch_trust` module): a worktree Delta built under its worktree
    ///    base whose repository the user trusts and whose agent configuration
    ///    matches the trusted `HEAD`, or whose exact commit the user
    ///    confirmed. A built worktree that needs a confirmation the launch did
    ///    not carry fails here, before any pane exists — `claude` would
    ///    otherwise open a blocking dialog at startup, no `UserPromptSubmit`
    ///    would ever fire, and the spawn would be reaped at the bind deadline.
    ///    A worktree of one of Delta's own clones whose branch changes agent
    ///    configuration of its own stops here instead, reporting
    ///    [`LaunchProgress::AwaitingAgentSettings`]: the session waits for the
    ///    user, with no pane.
    /// 2. Write Delta's session settings (hooks + theme) to the Delta-owned
    ///    path the launch argv points `--settings` at.
    /// 3. Check in with the session's actor ([`SessionInput::LaunchPrepared`]),
    ///    which records the [`PendingSpawn`] the launch's first hook will bind,
    ///    and await its reply. This step exists purely for its ordering: the
    ///    hooks the next step triggers land on that same mailbox, so the spawn
    ///    has to be recorded before the pane can exist — otherwise a fast agent
    ///    submits its launch prompt against a session that has nothing pending,
    ///    the hook is dismissed as external input, and the spawn recorded
    ///    afterwards has no hook left to bind it. The reply can also say
    ///    [`LaunchApproval::Abandon`] (the acceptance was rolled back while the
    ///    preparation ran), which ends the launch here with no pane created.
    /// 4. Issue the session its board credential and compose the `claude`
    ///    argv around it (see [`Self::claude_command`]). A credentials file
    ///    that cannot be written fails the launch here, with no pane created.
    /// 5. Launch the agent in its tmux pane.
    ///
    /// [`PendingSpawn`]: crate::interactor::session_actor::runtime::PendingSpawn
    async fn prepare_pane_launch(
        &self,
        session_id: &SessionId,
        launching: &LaunchingSpawn,
        pane: &PaneLaunch,
        self_sender: &mpsc::WeakUnboundedSender<SessionInput>,
    ) -> Result<LaunchProgress> {
        self.ensure_launch_dir_exists(&launching.workdir).await?;
        // Only a git working tree (`seed_trust`) is a candidate; the
        // launch-trust rule decides the rest, starting with "under Delta's own
        // worktree base" (see [`super::is_under_worktree_base`]).
        if pane.seed_trust {
            if let Some(confirmation) = self.pre_accept_launch_trust(launching).await? {
                return Ok(LaunchProgress::AwaitingAgentSettings(confirmation));
            }
        }
        self.write_session_settings().await?;
        if await_recorded_spawn(self_sender, launching).await == LaunchApproval::Abandon {
            return Ok(LaunchProgress::Launched);
        }
        let command =
            self.claude_command(session_id, &launching.token, &launching.workdir, &pane.args)?;
        self.tmux
            .create_session(launching.token.as_str(), &launching.workdir, &command)
            .await?;
        Ok(LaunchProgress::Launched)
    }

    /// Fail with [`Error::LaunchDirMissing`] unless `workdir` is an existing
    /// directory. Every path that creates a pane (a fresh or pull-request
    /// launch, a resume) runs this first, so a directory that is gone (a
    /// reused worktree removed behind git's back, a picked directory or a
    /// session's cwd deleted since) never reaches tmux.
    pub(in crate::interactor) async fn ensure_launch_dir_exists(
        &self,
        workdir: &str,
    ) -> Result<()> {
        if self.workspace.is_existing_dir(workdir).await? {
            Ok(())
        } else {
            Err(Error::LaunchDirMissing(workdir.to_owned()))
        }
    }
}

/// Ask the session's actor to record the pending spawn, and wait for it to have
/// done so.
///
/// Returns [`LaunchApproval::Abandon`] whenever the answer cannot be had — the
/// actor is gone (the interactor is shutting down) or dropped the reply — since
/// in every such case there is no session state left for a pane to belong to,
/// which is exactly what `Abandon` means to the caller.
async fn await_recorded_spawn(
    self_sender: &mpsc::WeakUnboundedSender<SessionInput>,
    launching: &LaunchingSpawn,
) -> LaunchApproval {
    let Some(sender) = self_sender.upgrade() else {
        return LaunchApproval::Abandon;
    };
    let (reply, wait) = oneshot::channel();
    let posted = sender.send(SessionInput::LaunchPrepared {
        token: launching.token.clone(),
        reply,
    });
    if posted.is_err() {
        return LaunchApproval::Abandon;
    }
    match wait.await {
        Ok(Ok(approval)) => approval,
        // The handler is infallible, so an `Err` payload cannot occur; a closed
        // channel means the actor retired mid-launch. Both leave nothing to
        // launch into.
        Ok(Err(_)) | Err(_) => LaunchApproval::Abandon,
    }
}
