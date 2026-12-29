//! The agent settings a branch of one of Delta's own clones brings, which its
//! session waits on the user to confirm.

use crate::launch_trust::AgentConfigChange;

/// What a session started in a worktree of one of Delta's own clones waits
/// for the user to confirm before its agent starts: the branch it launches on
/// changes agent configuration of its own, compared from its merge base with
/// the repository's default branch.
///
/// The repository itself was trusted before it was cloned, and trusting it
/// covers whatever reaches its default branch; what a branch adds on top was
/// written by the branch's author, so the session shows it and waits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentSettingsConfirmation {
    /// The branch the worktree is on, as the start point named it.
    pub branch: String,
    /// The commit the worktree is on — what the user confirms, and what a
    /// confirmation must name.
    pub commit: String,
    /// The agent-configuration paths the branch changes since its merge base
    /// with the default branch, with their diffs. Never empty.
    pub agent_config_changes: Vec<AgentConfigChange>,
}
