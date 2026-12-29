//! Repository-tab use cases: the repositories the account can see on GitHub,
//! a search among them, and one looked up by name — each row stamped with
//! whether Delta already knows a clone of it, so the page can tell when
//! starting there needs one.

use std::collections::HashSet;

use crate::error::{Error, Result};
use crate::github_repository::GithubRepository;
use crate::github_repository_list::GithubRepositoryList;
use crate::github_repository_lookup::GithubRepositoryLookup;
use crate::github_repository_page::GithubRepositoryPage;
use crate::interactor::pull_requests::GITHUB_HOST;
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::repository_ref::RepositoryRef;

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// The 30 most recently pushed repositories the account can see, archived
    /// ones left out, each stamped with whether Delta knows a clone of it.
    ///
    /// When `gh` is missing or not logged in the list is empty and
    /// `gh_available` is `false`, as for the PR tab, so the endpoint never
    /// fails on missing tooling.
    pub async fn list_github_repositories(&self) -> Result<GithubRepositoryList> {
        if !self.gh_cli.is_authenticated().await {
            return Ok(unavailable_list());
        }
        let page = self.gh_cli.recent_repositories().await?;
        self.stamped_list(page).await
    }

    /// The top 30 repositories whose name matches `text` (see
    /// [`crate::ports::GhCli::search_repositories`] for the scope), stamped as
    /// [`Self::list_github_repositories`] stamps its rows. A repeated `text` is
    /// answered from the gateway's brief cache.
    ///
    /// Blank `text` finds nothing, without asking GitHub: there is nothing to
    /// search for (the endpoint refuses it before it gets here).
    pub async fn search_github_repositories(&self, text: &str) -> Result<GithubRepositoryList> {
        let text = text.trim();
        if !self.gh_cli.is_authenticated().await {
            return Ok(unavailable_list());
        }
        if text.is_empty() {
            return Ok(GithubRepositoryList {
                gh_available: true,
                page: GithubRepositoryPage::default(),
            });
        }
        let page = self.gh_cli.search_repositories(text).await?;
        self.stamped_list(page).await
    }

    /// The repository `text` names — `owner/repo` or a GitHub URL (see
    /// [`RepositoryRef::parse`]) — so one outside the account's own and its
    /// organizations' can still be opened.
    ///
    /// Refused with [`Error::InvalidRepositoryRef`] when `text` names no
    /// repository, and with [`Error::GithubRepositoryNotFound`] when GitHub does
    /// not show it to this account. With `gh` missing or not logged in it is
    /// `gh_available: false` and no repository, as for the lists.
    pub async fn lookup_github_repository(&self, text: &str) -> Result<GithubRepositoryLookup> {
        let repository = RepositoryRef::parse(text)
            .ok_or_else(|| Error::InvalidRepositoryRef(text.trim().to_owned()))?;
        if !self.gh_cli.is_authenticated().await {
            return Ok(GithubRepositoryLookup {
                gh_available: false,
                repository: None,
            });
        }
        let found = self
            .gh_cli
            .lookup_repository(&repository)
            .await?
            .ok_or_else(|| Error::GithubRepositoryNotFound(repository.slug()))?;
        let known = self.known_github_clones().await?;
        Ok(GithubRepositoryLookup {
            gh_available: true,
            repository: Some(stamped(found, &known)),
        })
    }

    /// `page` with each row's `has_local_clone` filled in.
    async fn stamped_list(&self, page: GithubRepositoryPage) -> Result<GithubRepositoryList> {
        let known = self.known_github_clones().await?;
        Ok(GithubRepositoryList {
            gh_available: true,
            page: GithubRepositoryPage {
                repositories: page
                    .repositories
                    .into_iter()
                    .map(|repository| stamped(repository, &known))
                    .collect(),
                has_more: page.has_more,
            },
        })
    }

    /// The `github.com/<owner>/<name>` identity keys of every repository Delta
    /// knows a clone of — in its home or anywhere the Repository tab's
    /// aggregation finds one — lowercased, since GitHub names are matched
    /// whatever their case.
    async fn known_github_clones(&self) -> Result<HashSet<String>> {
        Ok(self
            .registered_github_identity_keys()
            .await?
            .into_iter()
            .map(|key| key.to_ascii_lowercase())
            .collect())
    }
}

/// `repository` with `has_local_clone` set from `known` (see
/// `known_github_clones`).
fn stamped(repository: GithubRepository, known: &HashSet<String>) -> GithubRepository {
    let key = format!("{GITHUB_HOST}/{}", repository.slug()).to_ascii_lowercase();
    GithubRepository {
        has_local_clone: known.contains(&key),
        ..repository
    }
}

/// The answer for a host where `gh` cannot be used.
fn unavailable_list() -> GithubRepositoryList {
    GithubRepositoryList {
        gh_available: false,
        page: GithubRepositoryPage::default(),
    }
}

#[cfg(test)]
mod tests;
