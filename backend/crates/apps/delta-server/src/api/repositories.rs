//! `/api/repositories` — the registered repositories.

use axum::extract::State;
use axum::Json;

use delta_wire::rest::{WireRepositoriesResponse, WireRepositoryEntry};

use crate::state::AppState;

use super::ApiError;

/// `GET /api/repositories` — registered repositories for the new-session
/// Repository tab, ordered by the most recent activity across each
/// repository's clones.
///
/// Aggregates the session history: every distinct (repo_root, clone_path)
/// pair becomes a clone, and clones whose `git config --get
/// remote.origin.url` collapses to the same normalised key bundle under one
/// repository. Clones whose path no longer exists on disk are filtered out
/// (lazy GC); a repository drained of every clone disappears too. Sessions
/// launched outside any git repo do not contribute — the Recent dirs list
/// (Directory tab) is where those surface.
pub(crate) async fn list_repositories(
    State(state): State<AppState>,
) -> Result<Json<WireRepositoriesResponse>, ApiError> {
    let repositories = state.interactor().list_repositories().await?;
    Ok(Json(WireRepositoriesResponse {
        repositories: repositories
            .into_iter()
            .map(WireRepositoryEntry::from)
            .collect(),
    }))
}
