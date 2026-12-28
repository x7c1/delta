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
}
