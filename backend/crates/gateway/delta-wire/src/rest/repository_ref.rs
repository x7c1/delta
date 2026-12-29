//! Wire form of a GitHub repository named by owner and name.

use delta_usecase::RepositoryRef;
use serde::Deserialize;
use ts_rs::TS;

/// A GitHub repository named by owner and name: `{ "owner": "x7c1", "name":
/// "delta" }` for `x7c1/delta`. Wire twin of the domain [`RepositoryRef`].
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, TS)]
#[ts(rename = "RepositoryRef")]
pub struct WireRepositoryRef {
    /// The account or organization that owns the repository.
    pub owner: String,
    /// The repository's name.
    pub name: String,
}

impl From<WireRepositoryRef> for RepositoryRef {
    fn from(repository: WireRepositoryRef) -> Self {
        RepositoryRef {
            owner: repository.owner,
            name: repository.name,
        }
    }
}
