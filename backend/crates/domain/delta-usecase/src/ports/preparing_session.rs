//! The fields a session waiting for its repository's clone is inserted with.

use delta_model::{AgentProvider, SessionId};

use crate::RepositoryRef;

/// What [`crate::ports::SessionRecordStore::insert_preparing_session`]
/// records: a session started from a repository Delta has no clone of yet,
/// which waits for the clone before anything is launched.
///
/// The row reads [`SessionStatus::Preparing`] until
/// [`crate::ports::SessionRecordStore::launch_prepared_session`] gives it the
/// launch's own snapshot and it reads `spawning`, like any other launch.
///
/// [`SessionStatus::Preparing`]: delta_model::SessionStatus::Preparing
#[derive(Debug, Clone)]
pub struct PreparingSession<'a> {
    /// The freshly-minted id the session will be launched under.
    pub id: &'a SessionId,
    /// Where Delta's clone of the repository will be:
    /// `<home>/repos/<owner>/<repo>`. Recorded as the session's `cwd` and
    /// `requested_workdir` until the launch replaces them with the worktree's
    /// path and the clone's.
    pub clone_path: &'a str,
    /// The repository the session waits for. Recorded as the row's awaited
    /// repository and as its repository display name (`owner/repo`).
    pub repository: &'a RepositoryRef,
    /// The AI-agent backend the session will run on.
    pub provider: AgentProvider,
    /// The GitHub pull request the session is being opened from, if any — the
    /// same snapshot [`crate::ports::SpawningSession::pull_request_number`] is.
    pub pull_request_number: Option<i64>,
}
