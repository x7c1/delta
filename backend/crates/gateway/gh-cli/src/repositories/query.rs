//! The GraphQL documents behind the Repository tab's three queries, and the
//! search query string a search runs.
//!
//! The documents are the contract with GitHub: the parser next door reads
//! exactly what they ask for.

/// The account's most recently pushed repositories — its own, those it
/// collaborates on and its organizations' — archived ones left out, plus who
/// the account is and which organizations it belongs to, which scope later
/// searches.
pub(super) const RECENT_GRAPHQL: &str = r#"
query {
  viewer {
    login
    organizations(first: 100) { nodes { login } }
    repositories(first: 30, isArchived: false, orderBy: {field: PUSHED_AT, direction: DESC},
      affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
      ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER]) {
      pageInfo { hasNextPage }
      nodes { nameWithOwner diskUsage pushedAt defaultBranchRef { name } }
    }
  }
}
"#;

/// The top repositories a search query string (`$q`, see
/// [`search_query`]) matches. The variable is `$q` rather than `$query`, which
/// `gh api graphql` reserves for the document itself.
pub(super) const SEARCH_GRAPHQL: &str = r#"
query($q: String!) {
  search(type: REPOSITORY, query: $q, first: 30) {
    repositoryCount
    pageInfo { hasNextPage }
    nodes { ... on Repository { nameWithOwner diskUsage pushedAt defaultBranchRef { name } } }
  }
}
"#;

/// One repository by owner and name. GitHub answers a repository it does not
/// show this account with a `NOT_FOUND` error.
pub(super) const LOOKUP_GRAPHQL: &str = r#"
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { nameWithOwner diskUsage isEmpty defaultBranchRef { name } }
}
"#;

/// Who the account is, as the recent query reports it: its login and the
/// organizations it belongs to. Searches are scoped to their repositories.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Viewer {
    pub(crate) login: String,
    pub(crate) organizations: Vec<String>,
}

/// The qualifiers every search carries: forks are included (a fork is a
/// repository the account works in like any other), archived repositories are
/// left out (as the recent list leaves them out), and the most recently updated
/// come first.
const SEARCH_SUFFIX: &str = "fork:true archived:false sort:updated-desc";

/// The GitHub search query string for `text`, typed in the Repository tab.
///
/// Usually the text matched against repository names within the account's
/// own and its organizations' repositories:
/// `<text> in:name user:<login> org:<org>…` followed by [`SEARCH_SUFFIX`].
///
/// When the text is `owner/partial`, the person is naming the owner: the
/// search is within `owner`'s repositories (`user:` matches an organization as
/// well), the scope qualifiers are dropped, and only `partial` is matched
/// against names — or nothing, listing all of `owner`'s, when it is empty.
/// `viewer` is read only in the first case, so the caller may pass `None` when
/// [`owner_of`] says the text names an owner.
pub(crate) fn search_query(text: &str, viewer: Option<&Viewer>) -> String {
    let text = text.trim();
    if let Some((owner, partial)) = split_owner(text) {
        let partial = partial.trim();
        return if partial.is_empty() {
            format!("user:{owner} {SEARCH_SUFFIX}")
        } else {
            format!("{partial} in:name user:{owner} {SEARCH_SUFFIX}")
        };
    }
    let mut query = format!("{text} in:name");
    if let Some(viewer) = viewer {
        query.push_str(&format!(" user:{}", viewer.login));
        for organization in &viewer.organizations {
            query.push_str(&format!(" org:{organization}"));
        }
    }
    query.push(' ');
    query.push_str(SEARCH_SUFFIX);
    query
}

/// The owner `text` names, when it is `owner/partial`.
pub(crate) fn owner_of(text: &str) -> Option<&str> {
    split_owner(text.trim()).map(|(owner, _)| owner)
}

/// `text` split at its one `/` into a non-blank owner (with no space in it)
/// and the partial name after it.
fn split_owner(text: &str) -> Option<(&str, &str)> {
    let (owner, partial) = text.split_once('/')?;
    let owner_is_a_name = !owner.is_empty() && !owner.contains(char::is_whitespace);
    (owner_is_a_name && !partial.contains('/')).then_some((owner, partial))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn viewer() -> Viewer {
        Viewer {
            login: "x7c1".into(),
            organizations: vec!["globex".into(), "acme".into()],
        }
    }

    #[test]
    fn a_search_is_scoped_to_the_account_and_its_organizations() {
        assert_eq!(
            search_query("delta", Some(&viewer())),
            "delta in:name user:x7c1 org:globex org:acme fork:true archived:false sort:updated-desc",
        );
    }

    #[test]
    fn surrounding_whitespace_is_not_searched_for() {
        assert_eq!(
            search_query("  delta  ", Some(&viewer())),
            search_query("delta", Some(&viewer())),
        );
    }

    #[test]
    fn an_owner_and_a_partial_name_search_that_owner_alone() {
        assert_eq!(
            search_query("rust-lang/car", Some(&viewer())),
            "car in:name user:rust-lang fork:true archived:false sort:updated-desc",
        );
        assert_eq!(owner_of("rust-lang/car"), Some("rust-lang"));
    }

    #[test]
    fn an_owner_with_nothing_after_the_slash_lists_that_owner() {
        assert_eq!(
            search_query("rust-lang/", None),
            "user:rust-lang fork:true archived:false sort:updated-desc",
        );
    }

    #[test]
    fn text_that_is_not_owner_and_partial_is_searched_as_it_is() {
        for text in ["/delta", "a b/c", "a/b/c"] {
            assert_eq!(owner_of(text), None, "{text}");
        }
        assert!(search_query("/delta", Some(&viewer())).starts_with("/delta in:name user:x7c1"));
    }

    #[test]
    fn every_search_includes_forks_and_leaves_archived_ones_out() {
        for query in [
            search_query("delta", Some(&viewer())),
            search_query("x7c1/del", None),
        ] {
            assert!(query.contains("fork:true"), "{query}");
            assert!(query.contains("archived:false"), "{query}");
            assert!(query.ends_with("sort:updated-desc"), "{query}");
        }
    }

    #[test]
    fn the_recent_query_leaves_archived_repositories_out_and_asks_whether_there_are_more() {
        assert!(RECENT_GRAPHQL.contains("isArchived: false"));
        assert!(RECENT_GRAPHQL.contains("first: 30"));
        assert!(RECENT_GRAPHQL.contains("hasNextPage"));
    }
}
