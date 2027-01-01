//! A session that keeps one of Delta's clones from being removed, in the
//! response for `GET /api/storage/delta-clones`.

use delta_usecase::DeltaHomeCloneSession;
use serde::Serialize;
use ts_rs::TS;

use super::WireStorageDeltaCloneSessionState;

/// A session that uses one of Delta's clones, so that Settings → Storage
/// cannot remove the clone: its `repo_root` or `cwd` is the clone, or it waits
/// for Delta to make the clone. Its name is made from `branch_at_launch`,
/// `title` and `id` the way the session list names a session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "StorageDeltaCloneSession")]
pub struct WireStorageDeltaCloneSession {
    pub id: String,
    /// The session's title; `null` when it has none yet.
    pub title: Option<String>,
    /// The branch the session was launched on; `null` outside a repository,
    /// on a detached HEAD, or before the launch.
    pub branch_at_launch: Option<String>,
    pub state: WireStorageDeltaCloneSessionState,
}

impl From<DeltaHomeCloneSession> for WireStorageDeltaCloneSession {
    fn from(session: DeltaHomeCloneSession) -> Self {
        Self {
            id: session.id.as_str().to_owned(),
            title: session.title,
            branch_at_launch: session.branch_at_launch,
            state: session.state.into(),
        }
    }
}
