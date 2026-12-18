//! The kept layout of each board, backing the board pane.

use async_trait::async_trait;

use delta_model::{BoardId, BoardLayout};

use super::SessionStore;
use crate::error::Result;

/// The last layout of each board the board pane drew, keyed by the board's
/// id, so a reload draws the same picture.
///
/// One of the concerns [`SessionStore`] gathers. Not tied to a session: every
/// session and worktree showing the same board shares its row, and deleting a
/// session leaves it.
#[async_trait]
pub trait BoardLayoutStore: Send + Sync {
    /// The layout kept for `board_id`, or `None` when none is.
    async fn board_layout(&self, board_id: &BoardId) -> Result<Option<BoardLayout>>;

    /// Keep `layout` (JSON object text, already checked by the caller) as the
    /// layout of `board_id`, produced by `engine`, replacing any kept before
    /// and stamping `updated_at`. The last write wins.
    async fn put_board_layout(&self, board_id: &BoardId, engine: &str, layout: &str) -> Result<()>;
}

#[async_trait]
impl BoardLayoutStore for Box<dyn SessionStore> {
    async fn board_layout(&self, board_id: &BoardId) -> Result<Option<BoardLayout>> {
        (**self).board_layout(board_id).await
    }

    async fn put_board_layout(&self, board_id: &BoardId, engine: &str, layout: &str) -> Result<()> {
        (**self).put_board_layout(board_id, engine, layout).await
    }
}
