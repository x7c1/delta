//! The refusal of a `POST /api/launch-trust` request that does not name exactly
//! one subject.

/// Why a launch-trust request does not name exactly one subject: it gives
/// neither or both of `workdir` and `repository`. A `400`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LaunchTrustSubjectError;

impl LaunchTrustSubjectError {
    /// A human-readable reason, used as the `400` response body.
    pub fn message(self) -> &'static str {
        "a launch-trust check names exactly one of a working directory (`workdir`) and a \
         repository (`repository`)"
    }
}
