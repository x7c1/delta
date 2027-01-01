//! The sizes on disk of Delta's own clones under its home, which Settings →
//! Storage reads separately from the list.

use crate::delta_clone_size::DeltaCloneSize;
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// The size on disk of every clone under Delta's home, sorted by path —
    /// read separately from
    /// [`Interactor::list_delta_home_clones`](crate::Interactor::list_delta_home_clones)
    /// because it walks every file, which takes a while for a large clone. A clone whose size
    /// cannot be read carries the reason instead. Empty without a home.
    pub async fn delta_home_clone_sizes(&self) -> Vec<DeltaCloneSize> {
        let mut found = self.delta_home_clones().await;
        found.sort_by(|a, b| a.path.cmp(&b.path));
        let mut sizes = Vec::with_capacity(found.len());
        for clone in found {
            let bytes = self.workspace.dir_size(&clone.path).await.map_err(|err| {
                tracing::warn!(
                    path = clone.path,
                    error = %crate::with_causes(&err),
                    "reading the size of Delta's clone failed"
                );
                crate::with_causes(&err)
            });
            sizes.push(DeltaCloneSize {
                path: clone.path,
                bytes,
            });
        }
        sizes
    }
}
