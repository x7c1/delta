//! One repository GitHub reported, for the new-session Repository tab.

use delta_usecase::GithubRepository;
use serde::Serialize;
use ts_rs::TS;

/// One repository GitHub reported, offered by the Repository tab as a place to
/// start a session.
///
/// `owner` and `name` are what a `repository` send names. `disk_usage_kb` is
/// GitHub's `diskUsage`, in KB. `pushed_at` (ISO-8601 UTC) is `null` when
/// GitHub did not say — a lookup does not ask. `default_branch` is `null` for a
/// repository with no commit, where no session can start. `has_local_clone`
/// says Delta already knows a clone of it (in its home or anywhere else), so
/// starting there needs no clone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "GithubRepository")]
pub struct WireGithubRepository {
    pub owner: String,
    pub name: String,
    pub disk_usage_kb: u64,
    pub pushed_at: Option<String>,
    pub default_branch: Option<String>,
    pub has_local_clone: bool,
}

impl From<GithubRepository> for WireGithubRepository {
    fn from(repository: GithubRepository) -> Self {
        Self {
            owner: repository.owner,
            name: repository.name,
            disk_usage_kb: repository.disk_usage_kb,
            pushed_at: repository.pushed_at,
            default_branch: repository.default_branch,
            has_local_clone: repository.has_local_clone,
        }
    }
}
