//! A GitHub repository named by owner and name.

/// A GitHub repository named by `owner/name`, as a new session started from a
/// repository names it (see [`crate::SendTarget::NewSessionFromRepository`]).
///
/// Unvalidated: the use case that resolves it to Delta's clone checks both
/// parts are GitHub names before either reaches a path or a `gh` argument.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RepositoryRef {
    /// The account or organization that owns the repository.
    pub owner: String,
    /// The repository's name.
    pub name: String,
}

impl RepositoryRef {
    /// The `owner/name` slug, as GitHub and `gh` write it.
    pub fn slug(&self) -> String {
        format!("{}/{}", self.owner, self.name)
    }

    /// Read a repository someone typed or pasted: `owner/repo`, or a GitHub URL
    /// (`https://github.com/owner/repo`, with or without the scheme, a `.git`
    /// suffix or a trailing path such as `/pull/12`), surrounding whitespace
    /// ignored.
    ///
    /// The scheme and the host (`www.` included) are read in any case, as
    /// GitHub reads them: `HTTPS://GitHub.com/owner/repo` is the same
    /// repository.
    ///
    /// `None` when `text` is neither, or when either part is not a GitHub name
    /// as Delta takes one (ASCII letters, digits, `.`, `_` and `-`, not
    /// beginning with `-`, and not `.`, `..` or `.git`) — so what it returns
    /// can be handed to `gh` as it is. A leading `.` (an organization's
    /// `.github`) is a name like any other.
    pub fn parse(text: &str) -> Option<Self> {
        let text = text.trim();
        let path = match strip_github_host(text) {
            Some(path) => path,
            // Without a host, only `owner/repo` itself: a longer path is not a
            // repository name.
            None if text.matches('/').count() == 1 => text,
            None => return None,
        };
        // Whatever follows the repository in a URL (a query, a fragment, a page
        // under it) is not part of its name.
        let path = path.split(['?', '#']).next().unwrap_or_default();
        let mut segments = path.split('/');
        let owner = segments.next()?;
        let name = segments.next()?;
        let name = name.strip_suffix(".git").unwrap_or(name);
        (is_github_name(owner) && is_github_name(name)).then(|| Self {
            owner: owner.to_owned(),
            name: name.to_owned(),
        })
    }
}

/// The path after `github.com/` in `text`, written with or without a scheme
/// and a `www.`, each in any case; `None` when `text` does not name
/// github.com.
fn strip_github_host(text: &str) -> Option<&str> {
    let rest = ["https://", "http://"]
        .iter()
        .find_map(|scheme| strip_prefix_ignoring_case(text, scheme))
        .unwrap_or(text);
    let rest = strip_prefix_ignoring_case(rest, "www.").unwrap_or(rest);
    let (host, path) = rest.split_once('/')?;
    host.eq_ignore_ascii_case("github.com").then_some(path)
}

/// `text` without `prefix`, which is matched ignoring ASCII case; `None` when
/// `text` does not start with it.
fn strip_prefix_ignoring_case<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let head = text.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix)
        .then(|| &text[prefix.len()..])
}

/// Whether `segment` is a GitHub account or repository name, as Delta takes
/// one: non-empty, only ASCII letters, digits, `.`, `_` and `-`, not beginning
/// with `-`, and not `.`, `..` or `.git`.
///
/// A leading `.` is allowed: organizations commonly have a `.github`
/// repository. A leading `-` is not, because the slug reaches `gh` as a
/// positional argument, where it could be parsed as an option; nor are `.`,
/// `..` and `.git`, which GitHub refuses too and which would name a directory
/// other than the repository's own once the name becomes part of a path.
pub(crate) fn is_github_name(segment: &str) -> bool {
    !segment.is_empty()
        && segment != "."
        && segment != ".."
        && !segment.eq_ignore_ascii_case(".git")
        && !segment.starts_with('-')
        && segment
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(text: &str) -> Option<String> {
        RepositoryRef::parse(text).map(|repository| repository.slug())
    }

    #[test]
    fn an_owner_and_a_name_are_read_as_they_are() {
        assert_eq!(parsed("x7c1/delta").as_deref(), Some("x7c1/delta"));
        assert_eq!(parsed("  x7c1/delta \n").as_deref(), Some("x7c1/delta"));
        assert_eq!(parsed("x7c1/delta.git").as_deref(), Some("x7c1/delta"));
        assert_eq!(
            parsed("x7c1/my.repo_1-x").as_deref(),
            Some("x7c1/my.repo_1-x")
        );
    }

    #[test]
    fn a_github_url_is_read_with_or_without_its_suffixes() {
        for url in [
            "https://github.com/x7c1/delta",
            "https://github.com/x7c1/delta.git",
            "https://github.com/x7c1/delta/",
            "https://github.com/x7c1/delta/pull/12",
            "https://github.com/x7c1/delta/tree/main/docs",
            "https://github.com/x7c1/delta?tab=readme",
            "https://github.com/x7c1/delta#readme",
            "http://github.com/x7c1/delta",
            "https://www.github.com/x7c1/delta",
            "github.com/x7c1/delta",
            "https://GitHub.com/x7c1/delta",
            "HTTPS://GitHub.com/x7c1/delta",
            "https://WWW.github.com/x7c1/delta",
            "Http://Www.GITHUB.COM/x7c1/delta",
        ] {
            assert_eq!(parsed(url).as_deref(), Some("x7c1/delta"), "{url}");
        }
    }

    #[test]
    fn a_name_beginning_with_a_dot_is_a_repository() {
        assert_eq!(parsed("x7c1/.github").as_deref(), Some("x7c1/.github"));
        assert_eq!(
            parsed("https://github.com/x7c1/.github").as_deref(),
            Some("x7c1/.github")
        );
    }

    #[test]
    fn anything_else_is_not_a_repository() {
        for text in [
            "",
            "delta",
            "x7c1/",
            "/delta",
            "x7c1/delta/pull/12",
            "https://gitlab.com/x7c1/delta",
            "https://github.com/x7c1",
            "https://github.com/",
            "-x/delta",
            "x7c1/.",
            "x7c1/..",
            ".git/delta",
            "x7c1/.git",
            "x7c1/de lta",
            "x7c1/../etc",
            "git@github.com:x7c1/delta.git",
        ] {
            assert_eq!(parsed(text), None, "{text:?}");
        }
    }
}
