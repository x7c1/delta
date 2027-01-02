//! Listing Delta's own clones under its home (`<home>/repos/<owner>/<repo>`)
//! for Settings → Storage, with whether each can be removed there.

use std::collections::HashSet;

use delta_model::SessionId;

use crate::delta_home_clone::DeltaHomeClone;
use crate::delta_home_clone_session::DeltaHomeCloneSession;
use crate::delta_home_clone_session_state::DeltaHomeCloneSessionState;
use crate::interactor::repository::clone_keep_reason;
use crate::interactor::{Interactor, InteractorCore};
use crate::ports::{
    GitWorktree, SessionStore, SessionUsingClone, TmuxDriver, Transcript, Workspace,
};
use crate::session_removal::KeepReason;

impl<T, X, S, W, G> Interactor<T, X, S, W, G>
where
    T: TmuxDriver + 'static,
    X: Transcript + 'static,
    S: SessionStore + 'static,
    W: Workspace + 'static,
    G: GitWorktree + 'static,
{
    /// Every clone under Delta's home, sorted by path, with why removing it
    /// now would keep it and the sessions that use it (one check,
    /// `InteractorCore::delta_clone_check`), whether it holds files git
    /// ignores, and what erasing everything would do to it. Empty without a
    /// home. Changes nothing but the worktree entries `git worktree prune`
    /// drops.
    ///
    /// A session that uses a clone is [`DeltaHomeCloneSessionState::Waiting`]
    /// while it is preparing, otherwise open or closed by whether it is live
    /// now (the registry's answer, as the session list's live head reads it).
    pub async fn list_delta_home_clones(&self) -> Vec<DeltaHomeClone> {
        let live: HashSet<SessionId> = self.live_session_ids().await.into_iter().collect();
        self.delta_home_clone_listing(&live).await
    }
}

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// [`Interactor::list_delta_home_clones`], with `live` the sessions that
    /// are live now.
    ///
    /// The erase removes the clean worktrees under the worktree base before
    /// it asks git about the clones, so for the erase git is asked as the
    /// erase will find each clone: without counting those worktrees
    /// ([`Self::worktrees_removed_without_force`],
    /// [`GitWorktree::clone_work_disregarding`]). A clone whose only
    /// worktrees are such ones reads as removed by the erase; one with a
    /// worktree the erase keeps (a dirty one, or one outside the worktree
    /// base) reads [`KeepReason::WorktreeLeft`]. A check that fails reads
    /// [`KeepReason::Failed`], as the erase would keep the clone.
    async fn delta_home_clone_listing(&self, live: &HashSet<SessionId>) -> Vec<DeltaHomeClone> {
        let mut found = self.delta_home_clones().await;
        if found.is_empty() {
            return Vec::new();
        }
        found.sort_by(|a, b| a.path.cmp(&b.path));
        let removed_worktrees = self.worktrees_removed_without_force().await;
        let mut clones = Vec::with_capacity(found.len());
        for clone in found {
            let check = self.delta_clone_check(&clone).await;
            let has_ignored_files = match self.git_worktree.has_ignored_files(&clone.path).await {
                Ok(found) => found,
                Err(err) => {
                    tracing::warn!(
                        path = clone.path,
                        error = %crate::with_causes(&err),
                        "checking Delta's clone for ignored files failed"
                    );
                    false
                }
            };
            let erase_kept = match self
                .git_worktree
                .clone_work_disregarding(&clone.path, &removed_worktrees)
                .await
            {
                Ok(None) => None,
                Ok(Some(work)) => Some(clone_keep_reason(work)),
                Err(err) => {
                    tracing::warn!(
                        path = clone.path,
                        error = %crate::with_causes(&err),
                        "checking Delta's clone for work failed; erasing would keep it"
                    );
                    Some(KeepReason::Failed(crate::with_causes(&err)))
                }
            };
            clones.push(DeltaHomeClone {
                repository: clone.repository(),
                path: clone.path,
                removal_blocked: check.blocker,
                sessions: check
                    .sessions
                    .into_iter()
                    .map(|used| listed_session(used, live))
                    .collect(),
                has_ignored_files,
                erase_kept,
            });
        }
        clones
    }
}

/// How the Storage list names `used`, a session that uses a clone: waiting
/// while it is preparing, else open when it is in `live`, else closed.
fn listed_session(used: SessionUsingClone, live: &HashSet<SessionId>) -> DeltaHomeCloneSession {
    let state = if used.waiting {
        DeltaHomeCloneSessionState::Waiting
    } else if live.contains(&used.session.id) {
        DeltaHomeCloneSessionState::Open
    } else {
        DeltaHomeCloneSessionState::Closed
    };
    DeltaHomeCloneSession {
        id: used.session.id,
        title: used.session.title,
        branch_at_launch: used.session.branch_at_launch,
        state,
    }
}
