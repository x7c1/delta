//! Listing Delta's own clones under its home (`<home>/repos/<owner>/<repo>`)
//! for Settings → Storage, with whether each can be removed there.

use crate::delta_home_clone::DeltaHomeClone;
use crate::interactor::repository::clone_keep_reason;
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::session_removal::KeepReason;

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Every clone under Delta's home, sorted by path, with why removing it
    /// now would keep it ([`Self::delta_clone_blocker`]), whether it holds
    /// files git ignores, and what erasing everything would do to it. Empty
    /// without a home. Changes nothing but the worktree entries `git worktree
    /// prune` drops.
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
    pub async fn list_delta_home_clones(&self) -> Vec<DeltaHomeClone> {
        let mut found = self.delta_home_clones().await;
        if found.is_empty() {
            return Vec::new();
        }
        found.sort_by(|a, b| a.path.cmp(&b.path));
        let removed_worktrees = self.worktrees_removed_without_force().await;
        let mut clones = Vec::with_capacity(found.len());
        for clone in found {
            let removal_blocked = self.delta_clone_blocker(&clone).await;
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
                removal_blocked,
                has_ignored_files,
                erase_kept,
            });
        }
        clones
    }
}
