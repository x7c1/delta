//! Request body for `POST /api/sessions/{id}/agent-settings/confirm`.

use serde::Deserialize;
use ts_rs::TS;

/// Request body for `POST /api/sessions/{id}/agent-settings/confirm`: the
/// commit the user confirmed, as the session's
/// [`WireAgentSettingsConfirmation`](super::WireAgentSettingsConfirmation)
/// showed it. A confirmation of any other commit is refused.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[ts(rename = "ConfirmAgentSettingsRequest")]
pub struct WireConfirmAgentSettingsRequest {
    pub commit: String,
}
