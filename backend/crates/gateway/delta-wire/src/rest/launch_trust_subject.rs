//! What a `POST /api/launch-trust` request asks about.

use delta_usecase::RepositoryRef;

/// What a launch-trust request asks about: a directory the user selected, or
/// a repository to start from in Delta's own clone of it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LaunchTrustSubject {
    Workdir(String),
    Repository(RepositoryRef),
}
