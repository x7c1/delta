//! A session started from a repository Delta has no clone of yet: accepted at
//! once as `preparing`, launched once Delta has cloned the repository into its
//! home, and failed when the clone does not happen.
//!
//! The accept ([`SessionContext::spawn_preparing`]) writes the row, its `main`
//! thread and the first send (`queued`, since no agent exists to give it to),
//! records a [`PreparingLaunch`], and starts the clone job — or joins it, when
//! another session already waits for the same repository. The job reports back
//! on this actor's mailbox ([`SessionContext::finish_preparation`]):
//!
//! - **The clone is ready**: the session's launch is accepted exactly as a
//!   new-session send in a worktree of the clone would be, except that it
//!   continues the row that already exists rather than inserting one
//!   (announcing [`SessionEvent::PreparationFinished`] as it does), and
//!   carries no first prompt on its command line. Every send the session holds
//!   is `queued` by then, and the launch's bind flushes them in order, from the
//!   first.
//! - **The clone failed**: the session ends `failed` with the reason, keeping
//!   its sends, as any launch that never bound does.
//!
//! Closing or removing the session while it waits takes it off the job's
//! waiters ([`CloneJobs::leave`](crate::interactor::repository::CloneJobs::leave)),
//! which stops the job when no other session waits for it.

use delta_model::{AgentProvider, ThreadId};

use crate::error::{Error, Result};
use crate::interactor::lifecycle::{FreshSpawn, UnboundLaunchEnd};
use crate::interactor::session_actor::actor::SessionContext;
use crate::interactor::session_actor::runtime::PreparingLaunch;
use crate::ports::{
    GitWorktree, PreparingSession, SessionEvent, SessionStore, SpawningSession, TmuxDriver,
    Transcript, Workspace,
};
use crate::worktree_spec::WorktreeSpec;
use crate::RepositoryRef;

/// The reason a session found preparing at startup is failed with: the clone
/// it waited for belonged to the previous process, and nothing resumes it.
pub(in crate::interactor) const PREPARATION_INTERRUPTED: &str =
    "Delta stopped while cloning the repository for this session, so the session was \
     not started; start it again to clone the repository again";

/// What a new session started from a repository Delta has no clone of asks
/// for: the first prompt, where the clone goes, and the launch to make once it
/// is there.
pub(in crate::interactor) struct PreparationRequest {
    pub first_prompt: String,
    pub repository: RepositoryRef,
    /// `<home>/repos/<owner>/<repo>`, as `locate_delta_clone` resolved it.
    pub destination: String,
    pub launch_option_ids: Vec<i64>,
    pub worktree: WorktreeSpec,
    pub provider: AgentProvider,
    pub pull_request_number: Option<i64>,
}

impl<T, X, S, W, G> SessionContext<'_, T, X, S, W, G>
where
    T: TmuxDriver + 'static,
    X: Transcript + 'static,
    S: SessionStore + 'static,
    W: Workspace + 'static,
    G: GitWorktree + 'static,
{
    /// **Accept** this freshly-minted session as one that waits for Delta to
    /// clone its repository, and start (or join) the clone.
    ///
    /// What can be refused without the clone is refused here, before anything
    /// is written: launch options that do not resolve, or a provider no
    /// adapter is wired for. What needs the clone (the worktree's start point,
    /// the launch-trust rule) is decided when the launch is accepted, once the
    /// clone is there, and fails the session then.
    pub(in crate::interactor) async fn spawn_preparing(
        &mut self,
        request: PreparationRequest,
    ) -> Result<FreshSpawn> {
        let PreparationRequest {
            first_prompt,
            repository,
            destination,
            launch_option_ids,
            worktree,
            provider,
            pull_request_number,
        } = request;
        self.resolve_launch_options(provider, &launch_option_ids)
            .await?;
        if provider != AgentProvider::Claude && self.adapter_backed_factory(provider).is_none() {
            return Err(Error::Agent(format!(
                "no {provider:?} adapter factory is wired into the interactor"
            )));
        }

        let (_session, main_thread_id) = self
            .store
            .insert_preparing_session(PreparingSession {
                id: self.id,
                clone_path: &destination,
                repository: &repository,
                provider,
                pull_request_number,
            })
            .await?;
        // `queued`, not `dispatched`: there is nothing to give it to until the
        // agent binds, which flushes the queue from its oldest row.
        let first_send = self
            .store
            .enqueue_queued_send(self.id, main_thread_id, None, &first_prompt, None)
            .await?;

        // Recorded before the job can report: its report lands on this same
        // mailbox, strictly after this message.
        self.state.start_preparing(PreparingLaunch {
            repository: repository.clone(),
            destination: destination.clone(),
            main_thread_id,
            provider,
            launch_option_ids,
            worktree,
            pull_request_number,
        });
        self.core
            .clone_for_session(&repository, &destination, self.id, self.self_sender.clone());
        tracing::info!(
            session_id = %self.id,
            repository = %repository.slug(),
            destination,
            "session accepted; it waits for Delta to clone its repository"
        );
        Ok(FreshSpawn {
            first_send: Some(first_send),
        })
    }

    /// The clone this session waits for ended: launch the session in it, or
    /// fail the session with the reason the clone did not happen.
    ///
    /// A report for a clone the session no longer waits for — it was closed or
    /// removed meanwhile, which already settled it — is ignored.
    ///
    /// Nobody waits on a reply here, so a launch the accept refuses (a start
    /// point that is no branch, launch options removed meanwhile) fails the
    /// session the way a launch that breaks later does: the row is marked
    /// `failed` with the reason and a `spawn_failed` goes out on the async
    /// seam.
    pub(in crate::interactor) async fn finish_preparation(
        &mut self,
        destination: &str,
        outcome: std::result::Result<(), String>,
    ) {
        let Some(preparing) = self.state.take_preparing_for(destination) else {
            tracing::debug!(
                session_id = %self.id,
                destination,
                "a clone finished for a session that no longer waits for it; ignoring it"
            );
            return;
        };
        let slug = preparing.repository.slug();
        let failure = match outcome {
            Err(message) => Some(format!("could not clone {slug}: {message}")),
            Ok(()) => match self.launch_prepared(preparing).await {
                Ok(()) => None,
                Err(err) => Some(crate::with_causes(&err)),
            },
        };
        let Some(reason) = failure else {
            return;
        };
        tracing::warn!(
            session_id = %self.id,
            repository = %slug,
            reason,
            "a session waiting for its repository's clone could not be launched"
        );
        let event = self
            .cancel_unbound_launch(None, UnboundLaunchEnd::Failed(Some(reason)))
            .await;
        self.emit_async_event(event);
    }

    /// Accept the launch of a session whose clone is now ready, in a worktree
    /// of the clone, continuing the row it already has.
    async fn launch_prepared(&mut self, preparing: PreparingLaunch) -> Result<()> {
        let PreparingLaunch {
            destination,
            main_thread_id,
            provider,
            launch_option_ids,
            worktree,
            pull_request_number,
            ..
        } = preparing;
        self.state.continue_prepared_row(main_thread_id);
        // No first prompt: every send the session holds is `queued`, and the
        // launch's bind flushes the queue from its oldest row.
        let accepted = match provider {
            AgentProvider::Claude => {
                self.spawn_fresh(
                    None,
                    destination,
                    launch_option_ids,
                    Some(worktree),
                    pull_request_number,
                )
                .await
            }
            provider => {
                self.spawn_adapter_session(
                    provider,
                    None,
                    destination,
                    launch_option_ids,
                    Some(worktree),
                    pull_request_number,
                )
                .await
            }
        };
        // A launch refused before writing its row leaves `prepared_row` set;
        // clear it so the next fresh launch inserts its own row.
        self.state.take_prepared_row();
        accepted.map(|_| ())
    }
}

impl<T, X, S, W, G> SessionContext<'_, T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Write the `spawning` row a launch being accepted records, returning its
    /// `main` thread: insert it for an ordinary fresh launch, or, for a session
    /// that prepared its clone, give the row it already has the launch's
    /// snapshot.
    pub(in crate::interactor::lifecycle) async fn write_spawning_row(
        &mut self,
        row: SpawningSession<'_>,
    ) -> Result<ThreadId> {
        match self.state.take_prepared_row() {
            Some(main_thread_id) => {
                self.store.launch_prepared_session(row).await?;
                // The row reads `spawning` from here on: say so, so that a
                // page showing the clone's progress stops at once rather than
                // at the launch's next lifecycle event.
                self.emit_async_event(SessionEvent::PreparationFinished {
                    session_id: self.id.clone(),
                });
                Ok(main_thread_id)
            }
            None => Ok(self.store.insert_spawning_session(row).await?.1),
        }
    }

    /// Stop waiting for the clone, if this session waits for one: take the
    /// preparing entry and leave the clone job, which stops when no other
    /// session waits for it. Returns whether the session was preparing.
    pub(in crate::interactor::lifecycle) fn stop_preparing(&mut self) -> bool {
        let Some(preparing) = self.state.take_preparing() else {
            return false;
        };
        let stopped = self.clone_jobs.leave(&preparing.destination, self.id);
        tracing::info!(
            session_id = %self.id,
            repository = %preparing.repository.slug(),
            clone_stopped = stopped,
            "the session stopped waiting for its repository's clone"
        );
        true
    }
}
