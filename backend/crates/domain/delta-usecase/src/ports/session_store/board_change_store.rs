//! The recorded changes of each board, and how far each session has read
//! them.

use async_trait::async_trait;

use delta_model::{BoardId, OpDescription, SessionId};

use super::{BoardChangesRead, SessionStore};
use crate::error::Result;
use crate::ports::BoardChangeAuthor;

/// How many recorded operations a board keeps: recording drops the oldest
/// beyond these.
pub const KEPT_BOARD_CHANGES: usize = 1000;

/// How many operations a session's first read of a board's changes answers
/// at most: the newest ones, the rest left out.
pub const FIRST_READ_BOARD_CHANGES: usize = 100;

/// Every operation applied to a board through Delta, by whom, keyed by the
/// board's own id (the `id` in its file), so a renamed or moved board keeps
/// its history; and, per session and board, a cursor at the newest operation
/// that session has read.
///
/// One of the concerns [`SessionStore`] gathers. The history is not tied to a
/// session: deleting one leaves the operations made for it, and drops only
/// its cursors.
#[async_trait]
pub trait BoardChangeStore: Send + Sync {
    /// Record `ops`, one batch applied to `board_id` for `session_id` by
    /// `author`, in the order of the batch, stamped with the current time;
    /// then drop the board's oldest operations beyond
    /// [`KEPT_BOARD_CHANGES`].
    async fn record_board_changes(
        &self,
        board_id: &BoardId,
        session_id: &SessionId,
        author: BoardChangeAuthor,
        ops: &[OpDescription],
    ) -> Result<()>;

    /// The operations on `board_id` recorded after `session_id`'s cursor for
    /// it, oldest first: a person's only, or every author's when
    /// `include_agent`. With no cursor yet, the newest
    /// [`FIRST_READ_BOARD_CHANGES`] of them, flagged when more were left out.
    /// Moves the cursor to the newest recorded operation on the board, of
    /// any author.
    async fn read_board_changes(
        &self,
        session_id: &SessionId,
        board_id: &BoardId,
        include_agent: bool,
    ) -> Result<BoardChangesRead>;

    /// How many operations by a person on `board_id` are newer than
    /// `session_id`'s cursor for it (every one recorded, with no cursor yet),
    /// counted up to one more than [`FIRST_READ_BOARD_CHANGES`] and no
    /// further: an answer above that constant means "more than a first read
    /// shows", not an exact count. Leaves the cursor where it is.
    async fn unread_board_changes(&self, session_id: &SessionId, board_id: &BoardId)
        -> Result<u64>;
}

#[async_trait]
impl BoardChangeStore for Box<dyn SessionStore> {
    async fn record_board_changes(
        &self,
        board_id: &BoardId,
        session_id: &SessionId,
        author: BoardChangeAuthor,
        ops: &[OpDescription],
    ) -> Result<()> {
        (**self)
            .record_board_changes(board_id, session_id, author, ops)
            .await
    }

    async fn read_board_changes(
        &self,
        session_id: &SessionId,
        board_id: &BoardId,
        include_agent: bool,
    ) -> Result<BoardChangesRead> {
        (**self)
            .read_board_changes(session_id, board_id, include_agent)
            .await
    }

    async fn unread_board_changes(
        &self,
        session_id: &SessionId,
        board_id: &BoardId,
    ) -> Result<u64> {
        (**self).unread_board_changes(session_id, board_id).await
    }
}
