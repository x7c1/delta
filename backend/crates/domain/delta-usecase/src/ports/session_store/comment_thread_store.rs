//! The comment threads on the nodes and edges of each board.

use async_trait::async_trait;

use delta_model::{BoardId, CommentTarget, CommentThreadId};

use super::{CommentThreadRead, CommentThreadSummary, NewComment, SessionStore};
use crate::error::Result;

/// The comment threads of each board, keyed by the board's own id (the `id`
/// in its file), each about one node or edge of it and holding its comments
/// in the order they were written.
///
/// One of the concerns [`SessionStore`] gathers. A thread is not tied to a
/// session: deleting the session a comment was written from leaves the
/// comment. A thread's target is not checked against the board here — the
/// same board can differ between worktrees and branches — so a reader leaves
/// out the threads whose target is not on the board as it reads it now.
#[async_trait]
pub trait CommentThreadStore: Send + Sync {
    /// Start the thread `thread_id` on `target` of `board_id` with its first
    /// comment, stamped with the current time. `false`, writing nothing, when
    /// a thread already has that id.
    async fn start_comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        target: &CommentTarget,
        first: NewComment<'_>,
    ) -> Result<bool>;

    /// Add `comment` to the end of the thread `thread_id` of `board_id`,
    /// stamped with the current time. `false`, writing nothing, when the
    /// board has no such thread.
    async fn add_comment(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        comment: NewComment<'_>,
    ) -> Result<bool>;

    /// Every thread of `board_id`, the one written in most recently first.
    async fn comment_threads(&self, board_id: &BoardId) -> Result<Vec<CommentThreadSummary>>;

    /// The thread `thread_id` of `board_id` with all its comments, oldest
    /// first; `None` when the board has no such thread.
    async fn comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
    ) -> Result<Option<CommentThreadRead>>;
}

#[async_trait]
impl CommentThreadStore for Box<dyn SessionStore> {
    async fn start_comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        target: &CommentTarget,
        first: NewComment<'_>,
    ) -> Result<bool> {
        (**self)
            .start_comment_thread(board_id, thread_id, target, first)
            .await
    }

    async fn add_comment(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        comment: NewComment<'_>,
    ) -> Result<bool> {
        (**self).add_comment(board_id, thread_id, comment).await
    }

    async fn comment_threads(&self, board_id: &BoardId) -> Result<Vec<CommentThreadSummary>> {
        (**self).comment_threads(board_id).await
    }

    async fn comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
    ) -> Result<Option<CommentThreadRead>> {
        (**self).comment_thread(board_id, thread_id).await
    }
}
