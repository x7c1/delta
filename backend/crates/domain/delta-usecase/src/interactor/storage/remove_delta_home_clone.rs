//! Removing one of Delta's own clones under its home that the user confirmed
//! in Settings → Storage. A clone the user made is never listed, asked about,
//! or removed.

use crate::delta_clone_removal::DeltaCloneRemoval;
use crate::error::{Error, Result};
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::session_removal::{DiskItem, KeepReason, SessionRemoval};

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Remove Delta's clone at `path`, which the user confirmed in Settings
    /// → Storage, unless something keeps it.
    ///
    /// `path` must be one of the paths
    /// [`Interactor::list_delta_home_clones`](crate::Interactor::list_delta_home_clones)
    /// lists, byte for byte; anything else — a clone of the user's, a path
    /// outside `<home>/repos/`, one through a symlink or with `..`, one that
    /// does not exist — is refused with [`Error::NotADeltaClone`] and nothing
    /// is touched.
    ///
    /// Every condition the list showed is checked again right before the
    /// removal ([`Self::remove_unused_delta_clone`]), so a session started
    /// on the clone, or a change made in it, while the confirmation was open
    /// keeps it: [`DeltaCloneRemoval::Kept`] with the reason. A removed
    /// clone's trust entry is forgotten, and an owner directory it leaves
    /// empty goes.
    pub async fn remove_delta_home_clone(&self, path: &str) -> Result<DeltaCloneRemoval> {
        let Some(clone) = self
            .delta_home_clones()
            .await
            .into_iter()
            .find(|clone| clone.path == path)
        else {
            tracing::warn!(
                path,
                "refused to remove a path that is not one of Delta's clones"
            );
            return Err(Error::NotADeltaClone(path.to_owned()));
        };
        let mut removal = SessionRemoval::default();
        self.remove_unused_delta_clone(&clone, &mut removal).await;
        Ok(removal_outcome(path, removal))
    }
}

/// What [`InteractorCore::remove_unused_delta_clone`] reported for the clone
/// at `path`, as the Storage removal answers it.
fn removal_outcome(path: &str, removal: SessionRemoval) -> DeltaCloneRemoval {
    let clone = DiskItem::Clone(path.to_owned());
    if let Some(kept) = removal.kept.iter().find(|kept| kept.item == clone) {
        return DeltaCloneRemoval::Kept(kept.reason.clone());
    }
    let trust = DiskItem::TrustEntry(path.to_owned());
    let trust_entry_kept = removal
        .kept
        .into_iter()
        .find(|kept| kept.item == trust)
        .map(|kept| match kept.reason {
            KeepReason::Failed(error) => error,
            other => other.to_string(),
        });
    DeltaCloneRemoval::Removed { trust_entry_kept }
}
