//! When each board id was last seen, and the removal of what the store keeps
//! for the ids no one has seen for a long time.

use async_trait::async_trait;

use delta_model::BoardId;

use super::SessionStore;
use crate::error::Result;

/// How many days a board id may go unseen before what the store keeps by it
/// is removed at the server's start (see
/// [`SeenBoardStore::forget_unseen_boards`]).
pub const UNSEEN_BOARD_RETENTION_DAYS: i64 = 90;

/// When each board id was last seen — listed, or opened — so that what the
/// store keeps by a board's id (its comment threads, its kept layout, its
/// recorded changes and the sessions' read positions in them) can be removed
/// once no board with that id has been seen for
/// [`UNSEEN_BOARD_RETENTION_DAYS`].
///
/// Deleting a board's file removes none of it, since the same board may still
/// exist on another branch or in another worktree; not being seen for that
/// long is what tells a board gone for good.
///
/// One of the concerns [`SessionStore`] gathers. Not tied to a session.
#[async_trait]
pub trait SeenBoardStore: Send + Sync {
    /// Record that the boards `board_ids` were seen now. An id already seen
    /// recently keeps its time, so a pane revalidating every few seconds does
    /// not write on every request; the time recorded is at most a day behind.
    async fn mark_boards_seen(&self, board_ids: &[BoardId]) -> Result<()>;

    /// Remove everything kept by every board id not seen for `unseen_days`
    /// days, its seen time included, and answer how many board ids were
    /// removed. A board id the store keeps something by but has no seen time
    /// for counts as seen now, so nothing is removed that has not gone unseen
    /// for the whole period.
    async fn forget_unseen_boards(&self, unseen_days: i64) -> Result<u64>;
}

#[async_trait]
impl SeenBoardStore for Box<dyn SessionStore> {
    async fn mark_boards_seen(&self, board_ids: &[BoardId]) -> Result<()> {
        (**self).mark_boards_seen(board_ids).await
    }

    async fn forget_unseen_boards(&self, unseen_days: i64) -> Result<u64> {
        (**self).forget_unseen_boards(unseen_days).await
    }
}
