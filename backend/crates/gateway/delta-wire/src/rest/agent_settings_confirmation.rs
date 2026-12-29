//! What a session still starting waits for the user to confirm: the agent
//! settings its branch changes.

use delta_usecase::AgentSettingsConfirmation;
use serde::Serialize;
use ts_rs::TS;

use crate::rest::launch_trust_response::WireAgentConfigChange;

/// The agent settings a session's branch changes, which the session waits for
/// the user to confirm before its agent starts: it works in a worktree of one
/// of Delta's own clones, on a branch that changes agent configuration of its
/// own, compared from its merge base with the repository's default branch.
///
/// Confirm with `POST /api/sessions/{id}/agent-settings/confirm` carrying
/// `commit`; refuse with `POST /api/sessions/{id}/agent-settings/refuse`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "AgentSettingsConfirmation")]
pub struct WireAgentSettingsConfirmation {
    /// The branch the session's worktree is on.
    pub branch: String,
    /// The commit the worktree is on: what a confirmation must name.
    pub commit: String,
    /// The agent-configuration paths the branch changes since its merge base
    /// with the default branch, with their diffs. Never empty.
    pub agent_config_changes: Vec<WireAgentConfigChange>,
}

impl From<AgentSettingsConfirmation> for WireAgentSettingsConfirmation {
    fn from(confirmation: AgentSettingsConfirmation) -> Self {
        Self {
            branch: confirmation.branch,
            commit: confirmation.commit,
            agent_config_changes: confirmation
                .agent_config_changes
                .into_iter()
                .map(WireAgentConfigChange::from)
                .collect(),
        }
    }
}
