//! `/api/github/repositories` — repositories on GitHub for the new-session
//! Repository tab: the account's recent ones, a search, and one looked up by
//! name.

use axum::extract::{Query, State};
use axum::Json;
use serde::Deserialize;

use delta_wire::rest::{WireGithubRepositoriesResponse, WireGithubRepositoryLookupResponse};

use crate::state::AppState;

use super::ApiError;

/// `GET /api/github/repositories` — the 30 most recently pushed repositories
/// the account can see, archived ones left out, each with `has_local_clone`.
///
/// When `gh` is not installed or not logged in, the answer is
/// `{ gh_available: false, repositories: [], has_more: false }` at `200`, as
/// for `GET /api/prs`.
pub(crate) async fn list_github_repositories(
    State(state): State<AppState>,
) -> Result<Json<WireGithubRepositoriesResponse>, ApiError> {
    let list = state.interactor().list_github_repositories().await?;
    Ok(Json(WireGithubRepositoriesResponse::from(list)))
}

/// Query parameters for `GET /api/github/repositories/search`.
#[derive(Debug, Deserialize)]
pub(crate) struct SearchGithubRepositoriesQuery {
    /// The typed text: part of a name, or `owner/partial`.
    q: String,
}

/// `GET /api/github/repositories/search?q=…` — the top 30 repositories whose
/// name matches `q`, in the shape of the recent list. Blank `q` is a `400`:
/// there is nothing to search for.
pub(crate) async fn search_github_repositories(
    State(state): State<AppState>,
    Query(query): Query<SearchGithubRepositoriesQuery>,
) -> Result<Json<WireGithubRepositoriesResponse>, ApiError> {
    if query.q.trim().is_empty() {
        return Err(ApiError::BadRequest(
            "a repository search needs some text in `q`".to_owned(),
        ));
    }
    let list = state
        .interactor()
        .search_github_repositories(&query.q)
        .await?;
    Ok(Json(WireGithubRepositoriesResponse::from(list)))
}

/// Query parameters for `GET /api/github/repositories/lookup`.
#[derive(Debug, Deserialize)]
pub(crate) struct LookupGithubRepositoryQuery {
    /// `owner/repo` or a GitHub URL.
    repository: String,
}

/// `GET /api/github/repositories/lookup?repository=…` — the repository named
/// by `owner/repo` or a GitHub URL. Text naming no repository is a `400`; a
/// repository GitHub does not show this account is a `404` with code
/// `github_repository_not_found`.
pub(crate) async fn lookup_github_repository(
    State(state): State<AppState>,
    Query(query): Query<LookupGithubRepositoryQuery>,
) -> Result<Json<WireGithubRepositoryLookupResponse>, ApiError> {
    let lookup = state
        .interactor()
        .lookup_github_repository(&query.repository)
        .await?;
    Ok(Json(WireGithubRepositoryLookupResponse::from(lookup)))
}
