//! What looking one repository up on GitHub returns: the repository plus the
//! gh-availability flag.

use crate::GithubRepository;

/// What looking one repository up returns: the repository, plus whether `gh`
/// could be used at all.
///
/// `repository` is `None` only when `gh_available` is `false`: a repository
/// GitHub does not show this account is [`crate::Error::GithubRepositoryNotFound`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GithubRepositoryLookup {
    pub gh_available: bool,
    pub repository: Option<GithubRepository>,
}
