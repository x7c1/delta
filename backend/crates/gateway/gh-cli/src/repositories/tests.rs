//! [`GithubRepositories`] fed canned `gh api graphql` output: what each
//! query sends GitHub, how its answer is read, and what is remembered.

use std::collections::VecDeque;
use std::sync::Mutex;

use async_trait::async_trait;

use super::*;

/// One call the canned runner received: which document, with which variables.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Call {
    document: &'static str,
    variables: Vec<(String, String)>,
}

/// Answers each run with the next canned output, in order, and records it.
#[derive(Default)]
struct CannedGh {
    answers: Mutex<VecDeque<GraphqlOutput>>,
    calls: Mutex<Vec<Call>>,
}

impl CannedGh {
    fn answering(answers: impl IntoIterator<Item = GraphqlOutput>) -> Self {
        Self {
            answers: Mutex::new(answers.into_iter().collect()),
            calls: Mutex::default(),
        }
    }

    fn calls(&self) -> Vec<Call> {
        self.calls.lock().unwrap().clone()
    }
}

#[async_trait]
impl GraphqlRunner for CannedGh {
    async fn run(
        &self,
        document: &str,
        variables: &[(&str, &str)],
    ) -> std::io::Result<GraphqlOutput> {
        let document = [RECENT_GRAPHQL, SEARCH_GRAPHQL, LOOKUP_GRAPHQL]
            .into_iter()
            .find(|known| *known == document)
            .expect("one of the repository documents");
        self.calls.lock().unwrap().push(Call {
            document,
            variables: variables
                .iter()
                .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
                .collect(),
        });
        Ok(self
            .answers
            .lock()
            .unwrap()
            .pop_front()
            .expect("a canned answer for every call"))
    }
}

/// `gh` exiting zero with `stdout`.
fn ok(stdout: &str) -> GraphqlOutput {
    GraphqlOutput {
        success: true,
        status: "exit status: 0".into(),
        stdout: stdout.as_bytes().to_vec(),
        stderr: String::new(),
    }
}

/// `gh` exiting non-zero with `stdout` and `stderr`.
fn failed(stdout: &str, stderr: &str) -> GraphqlOutput {
    GraphqlOutput {
        success: false,
        status: "exit status: 1".into(),
        stdout: stdout.as_bytes().to_vec(),
        stderr: stderr.into(),
    }
}

const RECENT: &str = r#"{
  "data": {
    "viewer": {
      "login": "x7c1",
      "organizations": { "nodes": [{ "login": "globex" }, { "login": "acme" }] },
      "repositories": {
        "pageInfo": { "hasNextPage": true },
        "nodes": [
          {
            "nameWithOwner": "x7c1/delta",
            "diskUsage": 1887437,
            "pushedAt": "2026-12-28T09:00:00Z",
            "defaultBranchRef": { "name": "main" }
          },
          {
            "nameWithOwner": "globex/empty",
            "diskUsage": 0,
            "pushedAt": null,
            "defaultBranchRef": null
          }
        ]
      }
    }
  }
}"#;

const SEARCH: &str = r#"{
  "data": {
    "search": {
      "repositoryCount": 2,
      "pageInfo": { "hasNextPage": false },
      "nodes": [
        {
          "nameWithOwner": "globex/delta-docs",
          "diskUsage": 120,
          "pushedAt": "2026-11-01T00:00:00Z",
          "defaultBranchRef": { "name": "trunk" }
        },
        {}
      ]
    }
  }
}"#;

fn slugs(page: &GithubRepositoryPage) -> Vec<String> {
    page.repositories
        .iter()
        .map(GithubRepository::slug)
        .collect()
}

#[tokio::test]
async fn the_recent_repositories_are_read_with_their_fields_and_the_more_flag() {
    let gh = GithubRepositories::new(CannedGh::answering([ok(RECENT)]));

    let page = gh.recent().await.unwrap();

    assert!(page.has_more);
    assert_eq!(slugs(&page), ["x7c1/delta", "globex/empty"]);
    let delta = &page.repositories[0];
    assert_eq!(delta.disk_usage_kb, 1_887_437);
    assert_eq!(delta.pushed_at.as_deref(), Some("2026-12-28T09:00:00Z"));
    assert_eq!(delta.default_branch.as_deref(), Some("main"));
    assert!(
        !delta.has_local_clone,
        "the gateway never sets the clone flag"
    );
    assert_eq!(page.repositories[1].default_branch, None);
    let calls = gh.runner.calls();
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].document, RECENT_GRAPHQL);
    assert!(
        calls[0].document.contains("isArchived: false"),
        "archived repositories are left out at the source"
    );
}

#[tokio::test]
async fn a_search_is_scoped_to_the_account_the_recent_query_reported() {
    let gh = GithubRepositories::new(CannedGh::answering([ok(RECENT), ok(SEARCH)]));
    gh.recent().await.unwrap();

    let page = gh.search("delta").await.unwrap();

    assert_eq!(
        slugs(&page),
        ["globex/delta-docs"],
        "a non-repository node is skipped"
    );
    assert!(page.has_more, "GitHub counts more matches than it returned");
    let calls = gh.runner.calls();
    assert_eq!(calls[1].document, SEARCH_GRAPHQL);
    assert_eq!(
        calls[1].variables,
        [(
            "q".to_owned(),
            "delta in:name user:x7c1 org:globex org:acme fork:true archived:false sort:updated-desc"
                .to_owned()
        )]
    );
}

#[tokio::test]
async fn a_first_search_learns_the_account_once_and_keeps_it() {
    let gh = GithubRepositories::new(CannedGh::answering([ok(RECENT), ok(SEARCH), ok(SEARCH)]));

    gh.search("delta").await.unwrap();
    gh.search("docs").await.unwrap();

    let documents: Vec<_> = gh.runner.calls().iter().map(|call| call.document).collect();
    assert_eq!(documents, [RECENT_GRAPHQL, SEARCH_GRAPHQL, SEARCH_GRAPHQL]);
    assert!(gh.runner.calls()[2].variables[0]
        .1
        .contains("user:x7c1 org:globex"));
}

#[tokio::test]
async fn an_owner_and_partial_search_drops_the_scope_and_needs_no_account() {
    let gh = GithubRepositories::new(CannedGh::answering([ok(SEARCH)]));

    gh.search("rust-lang/car").await.unwrap();

    let calls = gh.runner.calls();
    assert_eq!(calls.len(), 1, "the account is not asked for");
    assert_eq!(
        calls[0].variables[0].1,
        "car in:name user:rust-lang fork:true archived:false sort:updated-desc"
    );
}

#[tokio::test]
async fn a_repeated_search_is_answered_from_the_cache_without_asking_gh_again() {
    let gh = GithubRepositories::new(CannedGh::answering([ok(SEARCH)]));

    let first = gh.search("x7c1/del").await.unwrap();
    let second = gh.search("x7c1/del").await.unwrap();

    assert_eq!(first, second);
    assert_eq!(gh.runner.calls().len(), 1, "one gh call for two searches");
}

#[tokio::test]
async fn an_expired_search_asks_gh_again() {
    let gh = GithubRepositories::new(CannedGh::answering([ok(SEARCH), ok(SEARCH)]));
    gh.search("x7c1/del").await.unwrap();
    // Age the entry past the TTL rather than sleeping a minute.
    for (fetched_at, _) in gh.searches.lock().await.values_mut() {
        *fetched_at -= SEARCH_CACHE_TTL;
    }

    gh.search("x7c1/del").await.unwrap();

    assert_eq!(gh.runner.calls().len(), 2);
}

#[tokio::test]
async fn a_failed_search_is_a_command_error_and_is_not_cached() {
    let gh = GithubRepositories::new(CannedGh::answering([failed("", "HTTP 502"), ok(SEARCH)]));

    let err = gh.search("x7c1/del").await.unwrap_err();
    assert!(
        matches!(&err, Error::Command { stderr, .. } if stderr == "HTTP 502"),
        "{err:?}"
    );
    gh.search("x7c1/del").await.unwrap();
    assert_eq!(gh.runner.calls().len(), 2);
}

fn repository(owner: &str, name: &str) -> RepositoryRef {
    RepositoryRef {
        owner: owner.into(),
        name: name.into(),
    }
}

#[tokio::test]
async fn a_lookup_asks_for_the_owner_and_name_and_reads_the_repository() {
    let gh = GithubRepositories::new(CannedGh::answering([ok(r#"{
      "data": { "repository": {
        "nameWithOwner": "rust-lang/cargo",
        "diskUsage": 250000,
        "isEmpty": false,
        "defaultBranchRef": { "name": "master" }
      } }
    }"#)]));

    let found = gh
        .lookup(&repository("rust-lang", "cargo"))
        .await
        .unwrap()
        .expect("found");

    assert_eq!(found.slug(), "rust-lang/cargo");
    assert_eq!(found.disk_usage_kb, 250_000);
    assert_eq!(found.default_branch.as_deref(), Some("master"));
    assert_eq!(found.pushed_at, None, "a lookup does not ask");
    let calls = gh.runner.calls();
    assert_eq!(calls[0].document, LOOKUP_GRAPHQL);
    assert_eq!(
        calls[0].variables,
        [
            ("owner".to_owned(), "rust-lang".to_owned()),
            ("name".to_owned(), "cargo".to_owned())
        ]
    );
}

#[tokio::test]
async fn an_empty_repository_has_no_default_branch() {
    let gh = GithubRepositories::new(CannedGh::answering([ok(r#"{
      "data": { "repository": {
        "nameWithOwner": "x7c1/new", "diskUsage": 0, "isEmpty": true,
        "defaultBranchRef": null
      } }
    }"#)]));

    let found = gh
        .lookup(&repository("x7c1", "new"))
        .await
        .unwrap()
        .unwrap();

    assert_eq!(found.default_branch, None);
}

#[tokio::test]
async fn not_found_is_no_repository_although_gh_exits_non_zero() {
    // What `gh api graphql` prints for a repository GitHub does not show: the
    // body on stdout, the message on stderr, exit status 1.
    let gh = GithubRepositories::new(CannedGh::answering([failed(
        r#"{
          "data": { "repository": null },
          "errors": [{
            "type": "NOT_FOUND",
            "path": ["repository"],
            "message": "Could not resolve to a Repository with the name 'x7c1/missing'."
          }]
        }"#,
        "gh: Could not resolve to a Repository with the name 'x7c1/missing'.",
    )]));

    assert_eq!(
        gh.lookup(&repository("x7c1", "missing")).await.unwrap(),
        None
    );
}

#[tokio::test]
async fn another_lookup_failure_is_a_command_error() {
    let gh = GithubRepositories::new(CannedGh::answering([failed(
        r#"{ "errors": [{ "type": "RATE_LIMITED", "message": "API rate limit exceeded" }] }"#,
        "gh: API rate limit exceeded",
    )]));

    let err = gh.lookup(&repository("x7c1", "delta")).await.unwrap_err();

    assert!(
        matches!(&err, Error::Command { stderr, .. } if stderr.contains("rate limit")),
        "{err:?}"
    );
}

#[tokio::test]
async fn a_lookup_with_no_body_at_all_is_a_command_error() {
    let gh = GithubRepositories::new(CannedGh::answering([failed(
        "",
        "error connecting to api.github.com",
    )]));

    let err = gh.lookup(&repository("x7c1", "delta")).await.unwrap_err();

    assert!(matches!(err, Error::Command { .. }), "{err:?}");
}

#[tokio::test]
async fn a_malformed_name_is_a_parse_error() {
    let gh = GithubRepositories::new(CannedGh::answering([ok(r#"{
      "data": { "viewer": {
        "login": "x7c1",
        "organizations": { "nodes": [] },
        "repositories": { "pageInfo": { "hasNextPage": false },
          "nodes": [{ "nameWithOwner": "broken" }] }
      } }
    }"#)]));

    let err = gh.recent().await.unwrap_err();

    assert!(matches!(err, Error::Parse(_)), "{err:?}");
}
