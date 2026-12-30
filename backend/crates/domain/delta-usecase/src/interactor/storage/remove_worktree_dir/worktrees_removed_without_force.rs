//! Predicting which directories under the worktree base erasing everything
//! removes, for its preview.

use crate::error::Error;
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};

use super::super::child_path;
use super::refusal_without_force;

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// The directories under the worktree base that
    /// [`Self::remove_worktree_dir`] removes without `force` once no listed
    /// session works in them: the worktrees git knows that are clean, by
    /// [`refusal_without_force`]. Erasing everything removes each of them
    /// (the clean worktrees of the sessions it removes, then the clean
    /// leftovers), and keeps every other directory under the base, so these
    /// are the worktrees its preview sets aside when it asks about Delta's
    /// clones. Changes nothing.
    ///
    /// A worktree base that cannot be listed (absent, since no worktree
    /// session ran, or unreadable) gives none, and so does a directory git
    /// cannot be asked about: the erase would not remove it either (an
    /// unreadable base fails the erase's listing; a failed check keeps the
    /// directory). Either is logged.
    pub(in crate::interactor) async fn worktrees_removed_without_force(&self) -> Vec<String> {
        let base = self.worktree_base.as_str();
        let listing = match self.workspace.list_dirs(base, true).await {
            Ok(listing) => listing,
            Err(Error::InvalidWorkdir(reason)) => {
                tracing::debug!(base, reason, "no worktree base to look in");
                return Vec::new();
            }
            Err(err) => {
                tracing::warn!(base, error = %crate::with_causes(&err), "could not list the worktree base; counting none of its worktrees as removed");
                return Vec::new();
            }
        };
        let mut removed = Vec::new();
        for entry in listing.entries {
            let path = child_path(base, &entry.name);
            match self.git_worktree.inspect_worktree(&path).await {
                Ok(inspection) => {
                    if refusal_without_force(&path, inspection.as_ref()).is_none() {
                        removed.push(path);
                    }
                }
                Err(err) => tracing::warn!(
                    path,
                    error = %crate::with_causes(&err),
                    "could not ask git about a worktree; counting it as kept"
                ),
            }
        }
        removed
    }
}
