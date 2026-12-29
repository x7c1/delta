//! `/api/launch-trust` — whether a new worktree session needs the user's
//! confirmation before Claude Code's trust is pre-accepted for it.

use axum::extract::State;
use axum::Json;

use delta_wire::rest::{LaunchTrustSubject, WireLaunchTrustRequest, WireLaunchTrustResponse};

use crate::state::AppState;

use super::ApiError;

/// `POST /api/launch-trust` — check a new-session worktree launch against the
/// launch-trust rule before it is sent.
///
/// Answers `{ needs_confirmation, repository_untrusted, commit,
/// agent_config_changes }`. Creates no worktree and no session. For a
/// `workdir`, a remote start point's branch is fetched first, as the launch
/// itself would, and a `workdir` that does not exist or is not inside a git
/// repository is a `400`, as it is on the send. For a `repository`, only
/// whether the repository is trusted is answered, before Delta clones it; a
/// request naming both or neither is a `400`.
pub(crate) async fn check_launch_trust(
    State(state): State<AppState>,
    Json(req): Json<WireLaunchTrustRequest>,
) -> Result<Json<WireLaunchTrustResponse>, ApiError> {
    let (subject, start_point, provider) = req
        .into_parts()
        .map_err(|err| ApiError::BadRequest(err.message().to_owned()))?;
    let interactor = state.interactor();
    let check = match subject {
        LaunchTrustSubject::Workdir(workdir) => {
            interactor
                .check_launch_trust(&workdir, &start_point, provider)
                .await?
        }
        LaunchTrustSubject::Repository(repository) => {
            interactor
                .check_repository_launch_trust(&repository, &start_point, provider)
                .await?
        }
    };
    Ok(Json(WireLaunchTrustResponse::from(check)))
}
