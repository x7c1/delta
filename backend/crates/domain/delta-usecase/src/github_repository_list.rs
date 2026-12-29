//! What listing or searching GitHub's repositories returns: the page plus the
//! gh-availability flag.

use crate::GithubRepositoryPage;

/// What listing or searching GitHub's repositories returns: the page, plus
/// whether `gh` could be used at all.
///
/// `gh_available` is `false` when the `gh` CLI is missing or
/// `gh auth status` fails; the page is then empty, and the endpoint still
/// answers `200`, as `GET /api/prs` does, so the Repository tab shows how to
/// fix it instead of a failure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GithubRepositoryList {
    pub gh_available: bool,
    pub page: GithubRepositoryPage,
}
