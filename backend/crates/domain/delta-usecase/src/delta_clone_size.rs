//! The size on disk of one of Delta's clones, read separately from the
//! Storage list.

/// The size on disk of one of Delta's clones.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeltaCloneSize {
    /// The clone's resolved path, as
    /// [`DeltaHomeClone::path`](crate::DeltaHomeClone::path) gives it.
    pub path: String,
    /// The bytes of the files in it, or why they could not be counted.
    pub bytes: std::result::Result<u64, String>,
}
