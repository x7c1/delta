//! Response for `GET /api/github/repositories` and
//! `GET /api/github/repositories/search`.

use delta_usecase::GithubRepositoryList;
use serde::Serialize;
use ts_rs::TS;

use super::WireGithubRepository;

/// Response for the Repository tab's recent repositories and its searches.
///
/// `gh_available` is `false` when the `gh` CLI is missing or
/// `gh auth status` fails, as for `GET /api/prs`: `repositories` is then empty
/// and `has_more` `false`, and the endpoint still answers `200`, so the tab
/// shows how to fix it rather than a failure. `has_more` says GitHub has more
/// than the repositories listed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "GithubRepositoriesResponse")]
pub struct WireGithubRepositoriesResponse {
    pub gh_available: bool,
    pub repositories: Vec<WireGithubRepository>,
    pub has_more: bool,
}

impl From<GithubRepositoryList> for WireGithubRepositoriesResponse {
    fn from(list: GithubRepositoryList) -> Self {
        Self {
            gh_available: list.gh_available,
            repositories: list
                .page
                .repositories
                .into_iter()
                .map(WireGithubRepository::from)
                .collect(),
            has_more: list.page.has_more,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use delta_usecase::{GithubRepository, GithubRepositoryPage};

    #[test]
    fn a_page_serialises_with_the_field_names() {
        let value = WireGithubRepositoriesResponse::from(GithubRepositoryList {
            gh_available: true,
            page: GithubRepositoryPage {
                repositories: vec![GithubRepository {
                    owner: "x7c1".into(),
                    name: "delta".into(),
                    disk_usage_kb: 1024,
                    pushed_at: Some("2026-12-01T00:00:00Z".into()),
                    default_branch: None,
                    has_local_clone: true,
                }],
                has_more: true,
            },
        });
        assert_eq!(
            serde_json::to_value(value).unwrap(),
            serde_json::json!({
                "gh_available": true,
                "repositories": [{
                    "owner": "x7c1",
                    "name": "delta",
                    "disk_usage_kb": 1024,
                    "pushed_at": "2026-12-01T00:00:00Z",
                    "default_branch": null,
                    "has_local_clone": true,
                }],
                "has_more": true,
            }),
        );
    }
}
