//! A session waiting for the user to confirm the agent settings its branch
//! changes, before its agent starts.
//!
//! A worktree of one of Delta's own clones on a branch other than the default
//! is pre-accepted only when the branch changes no agent configuration of its
//! own (rule B' of the `launch_trust` module). When it does, the launch task
//! stops after the build and reports the [`AgentSettingsConfirmation`] on this
//! actor's mailbox ([`SessionContext::await_agent_settings`]). The session
//! then waits, still `spawning`, with no task running and no pane:
//!
//! - **Confirmed** ([`SessionContext::confirm_agent_settings`]), for exactly
//!   the commit shown: a new launch preparation starts, which skips the build
//!   and pre-accepts trust for that commit.
//! - **Refused** ([`SessionContext::refuse_agent_settings`]): the launch ends
//!   `failed` with a reason that says so, keeping every send, as any launch
//!   that never bound does.
//! - **Closed** meanwhile: the close cancels the launch as it cancels any
//!   launch still starting.

use std::sync::Arc;

use crate::agent_settings_confirmation::AgentSettingsConfirmation;
use crate::error::{Error, Result};
use crate::interactor::lifecycle::launch_prep::spawn_launch_preparation;
use crate::interactor::lifecycle::UnboundLaunchEnd;
use crate::interactor::session_actor::actor::SessionContext;
use crate::interactor::session_actor::runtime::LaunchTarget;
use crate::pane_token::PaneToken;
use crate::ports::{GitWorktree, SessionEvent, SessionStore, TmuxDriver, Transcript, Workspace};

impl<T, X, S, W, G> SessionContext<'_, T, X, S, W, G>
where
    T: TmuxDriver + 'static,
    X: Transcript + 'static,
    S: SessionStore + 'static,
    W: Workspace + 'static,
    G: GitWorktree + 'static,
{
    /// The launch task stopped after its build: the branch changes agent
    /// configuration of its own. Record what the session waits for and
    /// announce it with an [`SessionEvent::AgentSettingsConfirmationRequired`]
    /// on the async seam.
    ///
    /// A report for a launch the session no longer holds (it was closed
    /// meanwhile) is ignored.
    pub(in crate::interactor) fn await_agent_settings(
        &mut self,
        token: &PaneToken,
        confirmation: AgentSettingsConfirmation,
    ) {
        let Some(launching) = self.state.launching_for_token_mut(token) else {
            tracing::debug!(
                session_id = %self.id,
                token = %token.as_str(),
                "a launch stopped for its branch's agent settings after it was settled; \
                 ignoring it"
            );
            return;
        };
        launching.worktree_built = true;
        launching.awaiting_agent_settings = Some(confirmation.clone());
        tracing::info!(
            session_id = %self.id,
            branch = confirmation.branch,
            commit = confirmation.commit,
            "the session waits for the user to confirm its branch's agent settings"
        );
        self.emit_async_event(SessionEvent::AgentSettingsConfirmationRequired {
            session_id: self.id.clone(),
            confirmation,
        });
    }

    /// The user confirmed the agent settings the session showed, for
    /// `commit`: go on with the launch, pre-accepting trust for that commit.
    ///
    /// Refused with [`Error::AgentSettingsNotAwaited`] when the session waits
    /// for no confirmation, or for one of another commit; an unknown session
    /// is [`Error::SessionNotFound`].
    pub(in crate::interactor) async fn confirm_agent_settings(
        &mut self,
        commit: &str,
    ) -> Result<()> {
        let session_id = self.id.clone();
        let Some(launching) = self.state.launching_awaiting_agent_settings_mut() else {
            return Err(self.not_awaiting_agent_settings().await);
        };
        let awaited = launching
            .awaiting_agent_settings
            .as_ref()
            .map(|confirmation| confirmation.commit.as_str());
        if awaited != Some(commit) {
            return Err(Error::AgentSettingsNotAwaited(format!(
                "session {session_id} waits for a confirmation of commit {}, not {commit}",
                awaited.unwrap_or_default()
            )));
        }
        launching.awaiting_agent_settings = None;
        if let Some(worktree) = &mut launching.worktree {
            worktree.spec.confirmed_commit = Some(commit.to_owned());
        }
        let launching = launching.clone();
        tracing::info!(
            session_id = %session_id,
            commit,
            "the user confirmed the branch's agent settings; launching the session"
        );
        spawn_launch_preparation(
            Arc::clone(self.core),
            self.self_sender.clone(),
            session_id,
            launching,
        );
        Ok(())
    }

    /// The user refused the agent settings the session showed: end its
    /// launch `failed`, with a reason that says so, keeping its sends.
    /// Returns the [`SessionEvent::SpawnFailed`] for the transport to
    /// broadcast.
    ///
    /// Refused with [`Error::AgentSettingsNotAwaited`] when the session waits
    /// for no confirmation; an unknown session is [`Error::SessionNotFound`].
    pub(in crate::interactor) async fn refuse_agent_settings(
        &mut self,
    ) -> Result<Vec<SessionEvent>> {
        let Some(launching) = self.state.take_launching_awaiting_agent_settings() else {
            return Err(self.not_awaiting_agent_settings().await);
        };
        let branch = launching
            .awaiting_agent_settings
            .as_ref()
            .map(|confirmation| confirmation.branch.clone())
            .unwrap_or_default();
        let reason = format!(
            "the session was not started: the changes branch {branch} makes to the agent \
             settings were refused"
        );
        tracing::info!(
            session_id = %self.id,
            branch,
            "the user refused the branch's agent settings; failing the session"
        );
        let pane_token = match &launching.target {
            LaunchTarget::Pane(_) => Some(&launching.token),
            LaunchTarget::Adapter(_) => None,
        };
        let event = self
            .cancel_unbound_launch(pane_token, UnboundLaunchEnd::Failed(Some(reason)))
            .await;
        Ok(vec![event])
    }

    /// The error for a confirmation or refusal aimed at this session while it
    /// waits for none: [`Error::SessionNotFound`] for an unknown session,
    /// [`Error::AgentSettingsNotAwaited`] otherwise.
    async fn not_awaiting_agent_settings(&self) -> Error {
        match self.store.session(self.id).await {
            Ok(Some(_)) => Error::AgentSettingsNotAwaited(format!(
                "session {} is not waiting for its branch's agent settings to be confirmed",
                self.id
            )),
            Ok(None) => Error::SessionNotFound(self.id.as_str().to_owned()),
            Err(err) => err,
        }
    }
}
