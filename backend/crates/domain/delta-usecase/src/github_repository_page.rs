//! A page of repositories GitHub answered the Repository tab with.

use crate::GithubRepository;

/// A page of repositories GitHub answered with: the recent repositories, or a
/// search's top matches.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct GithubRepositoryPage {
    /// The repositories, in GitHub's order (most recently pushed or updated
    /// first).
    pub repositories: Vec<GithubRepository>,
    /// Whether GitHub has more than these: the page says so and suggests typing
    /// more, rather than loading more.
    pub has_more: bool,
}
