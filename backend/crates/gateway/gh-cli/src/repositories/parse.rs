//! Reading what the repository queries (`query.rs`) answer.
//!
//! Only the fields the documents ask for are read; extras are tolerated, so a
//! response that grows a sibling does not break the parser.

use delta_usecase::{GithubRepository, GithubRepositoryPage};
use serde::Deserialize;

use crate::error::{Error, Result};

use super::query::Viewer;

/// One repository node, as all three documents select it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RepositoryNode {
    name_with_owner: String,
    /// KB. GitHub may leave it `null` (a repository it has not measured yet).
    #[serde(default)]
    disk_usage: Option<u64>,
    #[serde(default)]
    pushed_at: Option<String>,
    /// Only the lookup asks; an empty repository has no default branch either.
    #[serde(default)]
    is_empty: Option<bool>,
    #[serde(default)]
    default_branch_ref: Option<BranchRef>,
}

#[derive(Debug, Deserialize)]
struct BranchRef {
    name: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
}

#[derive(Debug, Deserialize)]
struct Nodes<N> {
    nodes: Vec<N>,
}

#[derive(Debug, Deserialize)]
struct Login {
    login: String,
}

/// `{ data: { viewer: … } }` — the recent query.
#[derive(Debug, Deserialize)]
struct RecentResponse {
    data: RecentData,
}

#[derive(Debug, Deserialize)]
struct RecentData {
    viewer: RecentViewer,
}

#[derive(Debug, Deserialize)]
struct RecentViewer {
    login: String,
    organizations: Nodes<Login>,
    repositories: RepositoryConnection,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RepositoryConnection {
    page_info: PageInfo,
    nodes: Vec<RepositoryNode>,
}

/// `{ data: { search: … } }` — the search query.
#[derive(Debug, Deserialize)]
struct SearchResponse {
    data: SearchData,
}

#[derive(Debug, Deserialize)]
struct SearchData {
    search: SearchConnection,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchConnection {
    repository_count: u64,
    page_info: PageInfo,
    /// A search of type `REPOSITORY` yields repositories only, but the
    /// selection is a fragment, so a node of another type would come back as
    /// `{}`; such a node is skipped rather than failing the page.
    nodes: Vec<Option<serde_json::Value>>,
}

/// `{ data: { repository: … }, errors: [...] }` — the lookup.
#[derive(Debug, Deserialize)]
struct LookupResponse {
    #[serde(default)]
    data: Option<LookupData>,
    #[serde(default)]
    errors: Vec<GraphqlError>,
}

#[derive(Debug, Deserialize)]
struct LookupData {
    #[serde(default)]
    repository: Option<RepositoryNode>,
}

#[derive(Debug, Deserialize)]
struct GraphqlError {
    #[serde(rename = "type", default)]
    kind: Option<String>,
}

/// The recent repositories and the account they belong to.
pub(super) fn parse_recent(stdout: &[u8]) -> Result<(Viewer, GithubRepositoryPage)> {
    let response: RecentResponse = from_json(stdout)?;
    let viewer = response.data.viewer;
    let page = GithubRepositoryPage {
        repositories: viewer
            .repositories
            .nodes
            .into_iter()
            .map(into_repository)
            .collect::<Result<_>>()?,
        has_more: viewer.repositories.page_info.has_next_page,
    };
    let organizations = viewer
        .organizations
        .nodes
        .into_iter()
        .map(|organization| organization.login)
        .collect();
    Ok((
        Viewer {
            login: viewer.login,
            organizations,
        },
        page,
    ))
}

/// A search's matches. There are more when GitHub says there is a next page,
/// or counts more matches than it returned.
pub(super) fn parse_search(stdout: &[u8]) -> Result<GithubRepositoryPage> {
    let response: SearchResponse = from_json(stdout)?;
    let search = response.data.search;
    let repositories: Vec<GithubRepository> = search
        .nodes
        .into_iter()
        .flatten()
        .filter(|node| node.get("nameWithOwner").is_some())
        .map(|node| {
            serde_json::from_value::<RepositoryNode>(node)
                .map_err(|err| Error::Parse(format!("search node: {err}")))
                .and_then(into_repository)
        })
        .collect::<Result<_>>()?;
    let has_more =
        search.page_info.has_next_page || search.repository_count > repositories.len() as u64;
    Ok(GithubRepositoryPage {
        repositories,
        has_more,
    })
}

/// What the lookup's response says: the repository, not found (a `NOT_FOUND`
/// error, or no repository in the data), or another GraphQL error. A body that
/// is not JSON is an [`Error::Parse`].
pub(super) fn parse_lookup(stdout: &[u8]) -> Result<LookupAnswer> {
    let response: LookupResponse = from_json(stdout)?;
    if response
        .errors
        .iter()
        .any(|error| error.kind.as_deref() == Some("NOT_FOUND"))
    {
        return Ok(LookupAnswer::NotFound);
    }
    if !response.errors.is_empty() {
        return Ok(LookupAnswer::Failed);
    }
    match response.data.and_then(|data| data.repository) {
        Some(node) => into_repository(node).map(LookupAnswer::Found),
        None => Ok(LookupAnswer::NotFound),
    }
}

/// What a lookup's response says (see [`parse_lookup`]).
#[derive(Debug, PartialEq, Eq)]
pub(super) enum LookupAnswer {
    Found(GithubRepository),
    NotFound,
    /// GitHub answered with errors other than `NOT_FOUND`; `gh`'s stderr says
    /// what they were.
    Failed,
}

fn from_json<'a, T: Deserialize<'a>>(stdout: &'a [u8]) -> Result<T> {
    serde_json::from_slice(stdout).map_err(|err| {
        Error::Parse(format!(
            "{err} (input: {})",
            String::from_utf8_lossy(stdout)
        ))
    })
}

fn into_repository(node: RepositoryNode) -> Result<GithubRepository> {
    let (owner, name) = node
        .name_with_owner
        .split_once('/')
        .filter(|(owner, name)| !owner.is_empty() && !name.is_empty())
        .ok_or_else(|| {
            Error::Parse(format!(
                "malformed nameWithOwner `{}`",
                node.name_with_owner
            ))
        })?;
    let default_branch = match node.is_empty {
        Some(true) => None,
        _ => node.default_branch_ref.map(|branch| branch.name),
    };
    Ok(GithubRepository {
        owner: owner.to_owned(),
        name: name.to_owned(),
        disk_usage_kb: node.disk_usage.unwrap_or(0),
        pushed_at: node.pushed_at,
        default_branch,
        has_local_clone: false,
    })
}
