//! The enqueue: a user's text routed to the session its target names — the
//! session that owns an existing thread, or a fresh one minted for a
//! composer-first message. The send lifecycle's entry point, kept apart from
//! the lifecycle commands because it derives its session from the target
//! rather than acting on one it is handed; its later steps (`cancel_send`,
//! `release_send`) live in `send_cancellation`.

use delta_model::{Send, ThreadId};

use crate::error::{Error, Result};
use crate::interactor::session_actor::input::SessionInput;
use crate::interactor::Interactor;
use crate::ports::{GitWorktree, SessionEvent, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::send_target::SendTarget;

use super::new_session_from_repository::RepositoryLaunch;

impl<T, X, S, W, G> Interactor<T, X, S, W, G>
where
    T: TmuxDriver + 'static,
    X: Transcript + 'static,
    S: SessionStore + 'static,
    W: Workspace + 'static,
    G: GitWorktree + 'static,
{
    /// Enqueue a user input, routing it to the session the target names.
    ///
    /// The session is determined by the [`SendTarget`], never by a global
    /// "current" session:
    ///
    /// - [`SendTarget::Thread`] — an existing conversation. The owning session
    ///   is derived from the thread here (a read), then the enqueue executes
    ///   on that session's actor: ensured open (resumed if closed), the `send`
    ///   row written before the keystrokes, deferred `queued` when a turn is
    ///   in flight.
    /// - [`SendTarget::NewSession`] — a composer-first message. A fresh
    ///   session id is minted, its actor spawned, and the launch executes
    ///   there: the session row (status `spawning`), its `main` thread, and
    ///   the `send` row are all written *before* `claude` launches, so the
    ///   returned [`Send`] carries real ids.
    /// - [`SendTarget::NewSessionFromRepository`] — the same, in a worktree of
    ///   Delta's clone of a repository; when the clone is not there yet, the
    ///   session is accepted as `preparing` and launched once Delta has cloned
    ///   it (see `enqueue_new_session_from_repository`).
    ///
    /// Returns the created send plus any [`SessionEvent`]s the enqueue
    /// produced; the transport broadcasts them.
    pub async fn enqueue_send(
        &self,
        target: SendTarget,
        text: &str,
        locator_quote: Option<&str>,
    ) -> Result<(Send, Vec<SessionEvent>)> {
        match target {
            SendTarget::Thread {
                thread_id,
                branch_from,
            } => {
                // Derive the owning session from the target thread. A stale or
                // wrong id becomes a clean `ThreadNotFound` (404) rather than
                // an opaque failure downstream.
                let thread = self
                    .store
                    .thread(thread_id)
                    .await?
                    .ok_or_else(|| Error::ThreadNotFound(thread_id.value()))?;
                let session_id = thread.session_id;
                let text = text.to_owned();
                let locator_quote = locator_quote.map(str::to_owned);
                self.request(&session_id, move |reply| SessionInput::EnqueueToThread {
                    thread_id,
                    branch_from,
                    text,
                    locator_quote,
                    reply,
                })
                .await
            }
            SendTarget::NewSession {
                workdir,
                launch_option_ids,
                worktree,
                provider,
                pull_request_number,
            } => {
                // `locator_quote` is intentionally dropped here, not forwarded
                // to the spawn: a brand-new session has no earlier passage to
                // anchor, so there is nothing to locate. The persisted row
                // (and therefore the response) carries no quote.
                let id = Self::mint_session_id();
                let text = text.to_owned();
                let spawn = self
                    .request(&id, move |reply| SessionInput::SpawnFresh {
                        first_prompt: Some(text),
                        workdir,
                        launch_option_ids,
                        worktree,
                        provider,
                        pull_request_number,
                        reply,
                    })
                    .await?;
                let send = spawn
                    .first_send
                    .expect("spawn_fresh enqueues a send when a first prompt is given");
                Ok((send, Vec::new()))
            }
            SendTarget::NewSessionFromRepository {
                repository,
                launch_option_ids,
                worktree,
                provider,
                pull_request_number,
                trust_confirmed,
            } => {
                // `locator_quote` is dropped, as for `NewSession`.
                let launch = RepositoryLaunch {
                    launch_option_ids,
                    worktree,
                    provider,
                    pull_request_number,
                    trust_confirmed,
                };
                let send = self
                    .enqueue_new_session_from_repository(repository, launch, text)
                    .await?;
                Ok((send, Vec::new()))
            }
        }
    }

    /// Enqueue a plain send of `text` into the thread `thread_id`, as
    /// [`Self::enqueue_send`] does for a [`SendTarget::Thread`] with no
    /// branch, unless the thread's session already has a send with the same
    /// text waiting in its queue, not yet typed.
    ///
    /// For a notice Delta sends on its own, which repeats with the same text
    /// for as long as what it announces keeps happening: announced once while
    /// the agent is busy, and again once the earlier one was typed.
    ///
    /// Returns `None`, enqueueing nothing, when such a send is waiting;
    /// otherwise the created send and the events the enqueue produced, as
    /// [`Self::enqueue_send`] does. A closed session is resumed as it is
    /// there, and one that cannot be resumed is an error.
    pub async fn enqueue_send_unless_waiting(
        &self,
        thread_id: ThreadId,
        text: &str,
    ) -> Result<Option<(Send, Vec<SessionEvent>)>> {
        let thread = self
            .store
            .thread(thread_id)
            .await?
            .ok_or_else(|| Error::ThreadNotFound(thread_id.value()))?;
        let text = text.to_owned();
        self.request(&thread.session_id, move |reply| {
            SessionInput::EnqueueToThreadUnlessWaiting {
                thread_id,
                text,
                reply,
            }
        })
        .await
    }
}
