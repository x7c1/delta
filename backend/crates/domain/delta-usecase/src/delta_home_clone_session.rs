//! A session that keeps one of Delta's clones from being removed, as
//! Settings → Storage names it.

use delta_model::SessionId;

use crate::delta_home_clone_session_state::DeltaHomeCloneSessionState;

/// A session that uses one of Delta's clones, so that the clone cannot be
/// removed: its `repo_root` or `cwd` is the clone, or it waits for Delta to
/// make the clone.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeltaHomeCloneSession {
    pub id: SessionId,
    /// The session's title, as the session list carries it.
    pub title: Option<String>,
    /// The branch the session was launched on, as the session list carries
    /// it; with `title` and `id`, what its name is made from.
    pub branch_at_launch: Option<String>,
    pub state: DeltaHomeCloneSessionState,
}
