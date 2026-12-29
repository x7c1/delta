//! Driving the `gh` CLI for the PR and Repository tabs and for Delta's clones.
//!
//! Delta needs these things from `gh`: whether it is even usable on this host
//! (installed and authenticated), the search results behind each PR-tab lens,
//! the repositories the Repository tab offers (the account's recent ones, a
//! search, one looked up by name), a repository's default branch, and — for a
//! repository with no local clone yet — the clone itself. All of them go
//! through this port so the gateway owns subprocess concerns and the use case
//! stays a pure orchestration.

use async_trait::async_trait;

use crate::error::Result;
use crate::github_repository::GithubRepository;
use crate::github_repository_page::GithubRepositoryPage;
use crate::ports::CloneProgress;
use crate::pull_request::PullRequest;
use crate::pull_request_lens::PullRequestLens;
use crate::repository_ref::RepositoryRef;

/// Drives the `gh` CLI for the new-session PR and Repository tabs and for
/// Delta's clones.
///
/// Its responsibilities: report whether `gh` is even usable on this host
/// (installed AND authenticated), run the per-lens PR search query, list,
/// search and look up repositories on GitHub, read a repository's default
/// branch, and clone a repository the user has no local clone of. The gateway remembers a
/// successful availability check until the server restarts, so opening the PR
/// tab is cheap on a host where `gh` is set up, and asks again after a failed
/// one, so a `gh` installed or logged in while the server runs is found on the
/// next request; the per-lens results are also briefly memoised so toggling between
/// tabs does not re-shell on every focus change.
///
/// The use case checks [`Self::is_authenticated`] before any *listing* method
/// (the PR search and the three repository queries) and represents a missing
/// or unauthenticated `gh` as `gh_available: false` and an empty answer, so
/// the UI can render an inline hint without breaking the whole panel; a
/// listing method failing after that is a real error. [`Self::clone_repo`] and
/// [`Self::default_branch`] are not gated that way: their failure is a real
/// error, which the caller shows or works around.
#[async_trait]
pub trait GhCli: Send + Sync {
    /// Whether `gh` is installed AND `gh auth status` succeeds.
    ///
    /// A missing binary or any non-zero exit collapses to `false` — both
    /// are surfaced to the UI as "PR tab disabled, run `gh auth login`"
    /// rather than as a server error.
    async fn is_authenticated(&self) -> bool;

    /// Run the PR search for `lens` and return the parsed PR rows.
    ///
    /// `has_local_clone` on the rows is left at its default (`false`) —
    /// the use case fills it in by joining against the registered
    /// repositories. The gateway owns only the gh subprocess and its JSON
    /// parsing.
    async fn search_prs(&self, lens: PullRequestLens) -> Result<Vec<PullRequest>>;

    /// The 30 most recently pushed repositories the account can see (its own,
    /// those it collaborates on, and its organizations'), archived ones left
    /// out, and whether there are more.
    ///
    /// `has_local_clone` on the rows is left `false`; the use case fills it in.
    /// The gateway may remember who the account is and which organizations it
    /// belongs to, to scope [`Self::search_repositories`].
    async fn recent_repositories(&self) -> Result<GithubRepositoryPage>;

    /// The top 30 repositories whose name matches `text`, within the account's
    /// own and its organizations' repositories — or, when `text` is
    /// `owner/partial`, within `owner`'s — and whether there are more.
    ///
    /// The gateway may answer a repeated `text` from a brief cache.
    /// `has_local_clone` is left `false`, as for the recent repositories.
    async fn search_repositories(&self, text: &str) -> Result<GithubRepositoryPage>;

    /// The repository `repository` names, `None` when GitHub does not show it
    /// to this account (it does not exist or cannot be seen). `pushed_at` is
    /// not asked, and `has_local_clone` is left `false`.
    async fn lookup_repository(
        &self,
        repository: &RepositoryRef,
    ) -> Result<Option<GithubRepository>>;

    /// The default branch of `owner/name` on GitHub, `None` when the
    /// repository has none — it has no commit yet, so nothing could be checked
    /// out of a clone of it.
    ///
    /// An error means the question went unanswered (no network, no such
    /// repository, no permission), not that there is no default branch.
    async fn default_branch(&self, owner: &str, name: &str) -> Result<Option<String>>;

    /// Clone `owner/name` into `destination`, which must not exist yet.
    ///
    /// The caller (the clone use case) owns *where* a clone lands: it passes a
    /// temporary sibling path inside the clone root and renames the result onto
    /// the real destination itself, so this port never has to know about the
    /// half-cloned-directory problem. All it does is run one `gh repo clone`
    /// and report whether it succeeded, calling `progress` with each progress
    /// line git reports on the way.
    ///
    /// Dropping the returned future stops the clone: the `gh` process and the
    /// `git` it started are ended, so nothing writes into `destination` once
    /// the drop has returned.
    ///
    /// Unlike the listing methods, a failure here is a genuine
    /// [`crate::Error::Gh`]: a non-zero exit means the clone really failed (`gh`
    /// missing or unauthenticated, no such repository, no network, no
    /// permission), and the message is shown to the user.
    async fn clone_repo(
        &self,
        owner: &str,
        name: &str,
        destination: &str,
        progress: &(dyn Fn(CloneProgress) + Send + Sync),
    ) -> Result<()>;
}

#[async_trait]
impl GhCli for Box<dyn GhCli> {
    async fn is_authenticated(&self) -> bool {
        (**self).is_authenticated().await
    }

    async fn search_prs(&self, lens: PullRequestLens) -> Result<Vec<PullRequest>> {
        (**self).search_prs(lens).await
    }

    async fn recent_repositories(&self) -> Result<GithubRepositoryPage> {
        (**self).recent_repositories().await
    }

    async fn search_repositories(&self, text: &str) -> Result<GithubRepositoryPage> {
        (**self).search_repositories(text).await
    }

    async fn lookup_repository(
        &self,
        repository: &RepositoryRef,
    ) -> Result<Option<GithubRepository>> {
        (**self).lookup_repository(repository).await
    }

    async fn default_branch(&self, owner: &str, name: &str) -> Result<Option<String>> {
        (**self).default_branch(owner, name).await
    }

    async fn clone_repo(
        &self,
        owner: &str,
        name: &str,
        destination: &str,
        progress: &(dyn Fn(CloneProgress) + Send + Sync),
    ) -> Result<()> {
        (**self)
            .clone_repo(owner, name, destination, progress)
            .await
    }
}
