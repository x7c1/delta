//! Response for `GET /api/github/repositories/lookup`.

use delta_usecase::GithubRepositoryLookup;
use serde::Serialize;
use ts_rs::TS;

use super::WireGithubRepository;

/// Response for looking one repository up by `owner/repo` or a GitHub URL.
///
/// `repository` is `null` only when `gh_available` is `false` (the `gh` CLI is
/// missing or not logged in); a repository GitHub does not show this account
/// is a `404` with code `github_repository_not_found`, not this response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "GithubRepositoryLookupResponse")]
pub struct WireGithubRepositoryLookupResponse {
    pub gh_available: bool,
    pub repository: Option<WireGithubRepository>,
}

impl From<GithubRepositoryLookup> for WireGithubRepositoryLookupResponse {
    fn from(lookup: GithubRepositoryLookup) -> Self {
        Self {
            gh_available: lookup.gh_available,
            repository: lookup.repository.map(WireGithubRepository::from),
        }
    }
}
