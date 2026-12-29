//! Starting a session from `owner/repo`: in a worktree of Delta's clone of the
//! repository when the clone is there, or — when it is not — as a session that
//! waits for Delta to clone it. Plus the boot-time sweep of the sessions a
//! previous process left waiting.

use delta_model::{AgentProvider, Send, SessionId};

use crate::error::{Error, Result};
use crate::interactor::lifecycle::PREPARATION_INTERRUPTED;
use crate::interactor::session_actor::input::SessionInput;
use crate::interactor::Interactor;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::worktree_spec::WorktreeSpec;
use crate::RepositoryRef;

/// What a session started from a repository launches with, besides the
/// repository itself.
pub(super) struct RepositoryLaunch {
    pub(super) launch_option_ids: Vec<i64>,
    pub(super) worktree: WorktreeSpec,
    pub(super) provider: AgentProvider,
    pub(super) pull_request_number: Option<i64>,
    /// Whether the user confirmed trusting the repository.
    pub(super) trust_confirmed: bool,
}

impl<T, X, S, W, G> Interactor<T, X, S, W, G>
where
    T: TmuxDriver + 'static,
    X: Transcript + 'static,
    S: SessionStore + 'static,
    W: Workspace + 'static,
    G: GitWorktree + 'static,
{
    /// Start a session from `repository`, landing `text` on its `main` thread.
    ///
    /// - **Delta's clone is there** ([`InteractorCore::locate_delta_clone`]): exactly a
    ///   new-session send whose `workdir` is the clone, in a worktree of it.
    /// - **It is not**: the session is accepted at once as `preparing`, with
    ///   `text` as its first `queued` send, and launched once Delta has cloned
    ///   the repository into its home (see the `prepare_clone` lifecycle
    ///   module).
    ///
    /// Either way the repository must be trusted in Claude Code first, for a
    /// provider that runs it in a pane: a repository that is not, sent
    /// without `launch.trust_confirmed`, is refused with
    /// [`Error::RepositoryNeedsTrust`] and nothing created; with it, the trust
    /// is recorded for the path the clone takes (see
    /// [`InteractorCore::record_delta_clone_trust`]) before the session is
    /// accepted and the clone starts. Trusting the repository covers its
    /// default branch; what another branch changes in agent configuration is
    /// asked after the clone, by the session (see the `agent_settings`
    /// lifecycle module).
    ///
    /// A repository with no default branch — no commit, so nothing
    /// to cut a worktree from — is refused before any trust is recorded, with
    /// [`Error::RepositoryHasNoDefaultBranch`] and nothing created. Of a clone
    /// that is there, git answers; of one that is not, GitHub does through
    /// `gh`. A `gh` that cannot answer (no network, no such repository) does
    /// not refuse the send: the clone then fails for the same reason, and the
    /// session reports it.
    ///
    /// [`InteractorCore::locate_delta_clone`]: crate::interactor::InteractorCore::locate_delta_clone
    /// [`InteractorCore::record_delta_clone_trust`]: crate::interactor::InteractorCore::record_delta_clone_trust
    pub(super) async fn enqueue_new_session_from_repository(
        &self,
        repository: RepositoryRef,
        launch: RepositoryLaunch,
        text: &str,
    ) -> Result<Send> {
        let clone = self
            .locate_delta_clone(&repository.owner, &repository.name)
            .await?;
        let RepositoryLaunch {
            launch_option_ids,
            worktree,
            provider,
            pull_request_number,
            trust_confirmed,
        } = launch;
        // Asked first, being local and cheap; recorded only once nothing
        // else refuses the send.
        let record_trust = self.adapter_backed_factory(provider).is_none()
            && !self.is_delta_clone_trusted(&clone.path).await?;
        if record_trust && !trust_confirmed {
            return Err(Error::RepositoryNeedsTrust(repository.slug()));
        }
        let id = Self::mint_session_id();
        let first_prompt = text.to_owned();
        let spawn = if clone.cloned {
            if self
                .git_worktree
                .default_branch(&clone.path)
                .await?
                .is_none()
            {
                return Err(Error::RepositoryHasNoDefaultBranch(repository.slug()));
            }
            if record_trust {
                self.record_delta_clone_trust(&clone.path).await?;
            }
            self.request(&id, move |reply| SessionInput::SpawnFresh {
                first_prompt: Some(first_prompt),
                workdir: clone.path,
                launch_option_ids,
                worktree: Some(worktree),
                provider,
                pull_request_number,
                reply,
            })
            .await?
        } else {
            match self
                .gh_cli
                .default_branch(&repository.owner, &repository.name)
                .await
            {
                Ok(Some(_)) => {}
                Ok(None) => return Err(Error::RepositoryHasNoDefaultBranch(repository.slug())),
                Err(err) => tracing::warn!(
                    repository = %repository.slug(),
                    error = %crate::with_causes(&err),
                    "could not ask GitHub for the repository's default branch; cloning \
                     it anyway, so a clone that fails for the same reason says so"
                ),
            }
            if record_trust {
                self.record_delta_clone_trust(&clone.path).await?;
            }
            self.request(&id, move |reply| SessionInput::SpawnPreparing {
                first_prompt,
                repository,
                destination: clone.path,
                launch_option_ids,
                worktree,
                provider,
                pull_request_number,
                reply,
            })
            .await?
        };
        Ok(spawn
            .first_send
            .expect("a session started from a repository enqueues its first prompt"))
    }

    /// Fail every session a previous process left waiting for a clone: the
    /// clone died with that process, and nothing resumes it — starting the
    /// session again does. Their sends are kept. Returns their ids.
    ///
    /// Run at boot, before the server accepts a request: no session of this
    /// process can be preparing yet, so every preparing row is a leftover.
    pub async fn fail_interrupted_preparations(&self) -> Result<Vec<SessionId>> {
        let failed = self
            .store
            .fail_interrupted_preparations(PREPARATION_INTERRUPTED)
            .await?;
        if !failed.is_empty() {
            tracing::info!(
                count = failed.len(),
                "failed the sessions the previous process left waiting for a clone"
            );
        }
        Ok(failed)
    }
}
