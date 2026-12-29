//! One repository found on GitHub for the new-session Repository tab: among
//! the account's recently pushed ones, a search, or looked up by name.

/// One repository GitHub reported, with what the Repository tab needs to offer
/// it as a place to start a session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GithubRepository {
    /// The account or organization that owns the repository.
    pub owner: String,
    /// The repository's name.
    pub name: String,
    /// The repository's size as GitHub reports it (`diskUsage`), in KB. The page
    /// warns before a clone of a large one.
    pub disk_usage_kb: u64,
    /// When the repository was last pushed to (ISO-8601 UTC), `None` when
    /// GitHub does not say (a lookup does not ask).
    pub pushed_at: Option<String>,
    /// The repository's default branch, `None` when it has none: it has no
    /// commit yet, so no session can start in it.
    pub default_branch: Option<String>,
    /// Whether Delta already knows a clone of the repository (in its home or
    /// anywhere else it has seen one), so starting there needs no clone. The
    /// gateway leaves it `false`; the use case fills it in.
    pub has_local_clone: bool,
}

impl GithubRepository {
    /// The `owner/name` slug, as GitHub and `gh` write it.
    pub fn slug(&self) -> String {
        format!("{}/{}", self.owner, self.name)
    }
}
