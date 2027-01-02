//! A listed session that uses one of Delta's clones.

use delta_model::Session;

/// A session Delta still lists that uses one of Delta's clones, as
/// [`super::SessionHistoryStore::sessions_using_clone`] finds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionUsingClone {
    pub session: Session,
    /// Whether it waits for Delta's clone of the clone's repository (it is
    /// preparing), rather than only having the clone as its `repo_root` or
    /// `cwd`.
    pub waiting: bool,
}
