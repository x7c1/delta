//! How far a running clone has got.

/// One report of how far a running `gh repo clone` has got, as git's own
/// progress lines say it (`Receiving objects:  45% (450/1000)`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CloneProgress {
    /// The phase git is in, as git names it: `Counting objects`, `Compressing
    /// objects`, `Receiving objects`, `Resolving deltas`, `Updating files`, …
    pub phase: String,
    /// How far through that phase, in percent, when git reports one.
    pub percent: Option<u8>,
}
