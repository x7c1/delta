//! [`GithubRepositories`]: the Repository tab's queries to GitHub — the
//! account's recent repositories, a search among its and its organizations'
//! repositories, and one repository looked up by name.
//!
//! Each runs one GraphQL document (`repositories/query.rs`) through a
//! [`GraphqlRunner`], `gh api graphql` in production. Two things are kept in
//! memory: who the account is and which organizations it belongs to (read
//! once, for the server's life, to scope searches), and each search's answer
//! for [`SEARCH_CACHE_TTL`], so repeating a search does not ask GitHub again.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use tokio::sync::{Mutex, OnceCell};

use delta_usecase::{GithubRepository, GithubRepositoryPage, RepositoryRef};

use crate::error::{Error, Result};

mod graphql;
mod parse;
mod query;

pub(crate) use graphql::{GhGraphql, GraphqlOutput, GraphqlRunner};
use parse::{parse_lookup, parse_recent, parse_search, LookupAnswer};
use query::{owner_of, search_query, Viewer, LOOKUP_GRAPHQL, RECENT_GRAPHQL, SEARCH_GRAPHQL};

/// How long a search's answer is reused for the same query. Long enough that
/// retyping a search, or going back to it, does not ask GitHub again; short
/// enough that a repository created a minute ago shows up.
pub(crate) const SEARCH_CACHE_TTL: Duration = Duration::from_secs(60);

/// The Repository tab's queries to GitHub, run through `R`.
#[derive(Debug)]
pub(crate) struct GithubRepositories<R> {
    runner: R,
    /// The account and its organizations, from the first recent query (or the
    /// one a search runs to learn them). Never refreshed: who is logged in to
    /// `gh` does not change under a running server in practice.
    viewer: OnceCell<Viewer>,
    /// Search answers by query string, with when each was fetched.
    searches: Mutex<HashMap<String, (Instant, GithubRepositoryPage)>>,
}

impl<R: GraphqlRunner> GithubRepositories<R> {
    pub(crate) fn new(runner: R) -> Self {
        Self {
            runner,
            viewer: OnceCell::new(),
            searches: Mutex::new(HashMap::new()),
        }
    }

    /// The account's 30 most recently pushed repositories, archived ones left
    /// out. Remembers the account for later searches.
    pub(crate) async fn recent(&self) -> Result<GithubRepositoryPage> {
        let (viewer, page) = self.fetch_recent().await?;
        // The first answer is kept; a later one names the same account.
        let _ = self.viewer.set(viewer);
        Ok(page)
    }

    /// The top 30 repositories matching `text` (see [`search_query`]), from
    /// the cache when the same query was answered within
    /// [`SEARCH_CACHE_TTL`].
    pub(crate) async fn search(&self, text: &str) -> Result<GithubRepositoryPage> {
        // An `owner/partial` search names its own scope, so it needs no viewer.
        let viewer = match owner_of(text) {
            Some(_) => None,
            None => Some(self.viewer().await?),
        };
        let q = search_query(text, viewer);
        let now = Instant::now();
        if let Some((fetched_at, page)) = self.searches.lock().await.get(&q) {
            if now.duration_since(*fetched_at) < SEARCH_CACHE_TTL {
                return Ok(page.clone());
            }
        }
        let output = self.run("search", SEARCH_GRAPHQL, &[("q", &q)]).await?;
        let page = parse_search(&output.stdout)?;
        let mut searches = self.searches.lock().await;
        // Drop what has expired, so the cache holds only the searches it can still answer.
        searches.retain(|_, (fetched_at, _)| now.duration_since(*fetched_at) < SEARCH_CACHE_TTL);
        searches.insert(q, (now, page.clone()));
        Ok(page)
    }

    /// The repository `repository` names, `None` when GitHub does not show it
    /// to this account (`NOT_FOUND`).
    pub(crate) async fn lookup(
        &self,
        repository: &RepositoryRef,
    ) -> Result<Option<GithubRepository>> {
        let variables = [
            ("owner", repository.owner.as_str()),
            ("name", repository.name.as_str()),
        ];
        let output = self
            .runner
            .run(LOOKUP_GRAPHQL, &variables)
            .await
            .map_err(Error::from)?;
        // `gh` exits non-zero on a `NOT_FOUND`, but still prints the response,
        // so the body is read before the exit status.
        match parse_lookup(&output.stdout) {
            Ok(LookupAnswer::NotFound) => Ok(None),
            _ if !output.success => Err(command_error(
                &format!("lookup {}", repository.slug()),
                &output,
            )),
            Ok(LookupAnswer::Found(found)) => Ok(Some(found)),
            Ok(LookupAnswer::Failed) => Err(Error::Parse(format!(
                "lookup {}: GraphQL errors although gh exited zero",
                repository.slug()
            ))),
            Err(err) => Err(err),
        }
    }

    /// The account and its organizations, asking GitHub (the recent query)
    /// only the first time.
    async fn viewer(&self) -> Result<&Viewer> {
        self.viewer
            .get_or_try_init(|| async { self.fetch_recent().await.map(|(viewer, _)| viewer) })
            .await
    }

    async fn fetch_recent(&self) -> Result<(Viewer, GithubRepositoryPage)> {
        let output = self.run("recent repositories", RECENT_GRAPHQL, &[]).await?;
        parse_recent(&output.stdout)
    }

    /// Run `document`, turning a non-zero exit into [`Error::Command`].
    async fn run(
        &self,
        what: &str,
        document: &str,
        variables: &[(&str, &str)],
    ) -> Result<GraphqlOutput> {
        let output = self
            .runner
            .run(document, variables)
            .await
            .map_err(Error::from)?;
        if output.success {
            Ok(output)
        } else {
            Err(command_error(what, &output))
        }
    }
}

fn command_error(what: &str, output: &GraphqlOutput) -> Error {
    Error::Command {
        command: format!("gh api graphql ({what})"),
        status: output.status.clone(),
        stderr: output.stderr.clone(),
    }
}

#[cfg(test)]
mod tests;
