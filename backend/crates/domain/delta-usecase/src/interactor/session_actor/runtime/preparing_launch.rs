//! The preparing window: a session started from a repository Delta has no
//! clone of, waiting for the clone before anything is launched.

use delta_model::{AgentProvider, ThreadId};

use crate::worktree_spec::WorktreeSpec;
use crate::RepositoryRef;

use super::SessionRuntime;

/// A session waiting for Delta to clone the repository it was started from.
///
/// `POST /api/sends` with a `repository` Delta has no clone of answers at once:
/// the row exists (listed as `preparing`), the first send is recorded `queued`,
/// and a clone job is started or joined. This entry is what the actor holds
/// until the job reports back ([`SessionInput::CloneFinished`]): everything the
/// launch will need once the clone is there.
///
/// Like a [`LaunchingSpawn`](super::LaunchingSpawn) it makes the session live
/// ([`SessionRuntime::has_live_pane`]), keeps the actor alive
/// ([`SessionRuntime::is_empty`]), and makes
/// [`SessionRuntime::is_launching_or_pending`] true, so a plain send arriving
/// now is queued and a branch send refused.
///
/// [`SessionInput::CloneFinished`]: crate::interactor::session_actor::input::SessionInput::CloneFinished
#[derive(Debug, Clone)]
pub struct PreparingLaunch {
    /// The repository being cloned.
    pub repository: RepositoryRef,
    /// Where the clone lands: `<home>/repos/<owner>/<repo>`. The key the clone
    /// job reports under, and the repository the worktree is cut from.
    pub destination: String,
    /// The session's `main` thread, which the eager row already has.
    pub main_thread_id: ThreadId,
    /// The launch the session asked for, applied once the clone is ready.
    pub provider: AgentProvider,
    pub launch_option_ids: Vec<i64>,
    pub worktree: WorktreeSpec,
    pub pull_request_number: Option<i64>,
}

impl SessionRuntime {
    /// Record a session that now waits for its repository's clone.
    pub fn start_preparing(&mut self, preparing: PreparingLaunch) {
        debug_assert!(
            self.preparing.is_none()
                && self.launching_spawn.is_none()
                && self.pending_spawn.is_none(),
            "a session id is minted per spawn, so at most one launch is ever in flight"
        );
        self.preparing = Some(preparing);
    }

    /// Take the preparing entry back out if it waits for `destination` — the
    /// clone job reporting its outcome. `None` when the session stopped
    /// waiting (it was closed or removed), so the report is stale.
    pub fn take_preparing_for(&mut self, destination: &str) -> Option<PreparingLaunch> {
        if self
            .preparing
            .as_ref()
            .is_some_and(|preparing| preparing.destination == destination)
        {
            return self.preparing.take();
        }
        None
    }

    /// Take the preparing entry whatever it waits for — the user closing or
    /// removing the session.
    pub fn take_preparing(&mut self) -> Option<PreparingLaunch> {
        self.preparing.take()
    }

    /// Note that the launch about to be accepted continues a session whose
    /// row already exists, preparing, with `main_thread_id` as its `main`
    /// thread — so the launch updates that row instead of inserting one.
    pub fn continue_prepared_row(&mut self, main_thread_id: ThreadId) {
        self.prepared_row = Some(main_thread_id);
    }

    /// The `main` thread of the preparing row the launch being accepted
    /// continues, clearing it: `None` for an ordinary fresh launch, whose row
    /// is still to be inserted.
    pub fn take_prepared_row(&mut self) -> Option<ThreadId> {
        self.prepared_row.take()
    }

    /// Whether the session waits for a clone, for the test seams.
    #[cfg(test)]
    pub(crate) fn is_preparing(&self) -> bool {
        self.preparing.is_some()
    }
}
