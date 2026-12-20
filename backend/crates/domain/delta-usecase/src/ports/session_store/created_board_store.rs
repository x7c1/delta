//! The boards Delta created, backing the board listing.

use async_trait::async_trait;

use super::SessionStore;
use crate::error::Result;

/// The board files Delta created, by the working directory they were created
/// in and their path below it, so the board listing can show a board its walk
/// of the directory does not reach (one in a hidden directory, say).
///
/// One of the concerns [`SessionStore`] gathers. Not tied to a session: every
/// session in the same working directory sees the same records, and deleting
/// a session leaves them.
#[async_trait]
pub trait CreatedBoardStore: Send + Sync {
    /// Record that Delta created the board at `path` (relative, with `/`
    /// separators) below the working directory `workdir`. Recording a board
    /// already recorded is not an error and keeps the one record.
    async fn record_created_board(&self, workdir: &str, path: &str) -> Result<()>;

    /// The paths of the boards recorded below `workdir`, sorted.
    async fn created_boards(&self, workdir: &str) -> Result<Vec<String>>;

    /// Forget the board at `path` below `workdir`; forgetting one not
    /// recorded is not an error.
    async fn forget_created_board(&self, workdir: &str, path: &str) -> Result<()>;
}

#[async_trait]
impl CreatedBoardStore for Box<dyn SessionStore> {
    async fn record_created_board(&self, workdir: &str, path: &str) -> Result<()> {
        (**self).record_created_board(workdir, path).await
    }

    async fn created_boards(&self, workdir: &str) -> Result<Vec<String>> {
        (**self).created_boards(workdir).await
    }

    async fn forget_created_board(&self, workdir: &str, path: &str) -> Result<()> {
        (**self).forget_created_board(workdir, path).await
    }
}
