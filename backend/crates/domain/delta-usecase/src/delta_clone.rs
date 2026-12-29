//! Where Delta's own clone of a repository is, in Delta's home.

/// Where Delta's clone of one repository is: `<home>/repos/<owner>/<repo>`,
/// as the interactor's `locate_delta_clone` resolves it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeltaClone {
    /// Absolute path of the clone: the existing one, or the path a new clone
    /// of the repository would take.
    pub path: String,
    /// Whether a clone (a git workspace) is already at [`Self::path`].
    pub cloned: bool,
}
