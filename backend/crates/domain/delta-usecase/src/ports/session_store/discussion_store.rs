//! The discussions on the nodes, edges, lanes and groups of each board.

use async_trait::async_trait;

use delta_model::{BoardId, CommentTarget, DiscussionId};

use super::{DiscussionRead, DiscussionSummary, NewComment, SessionStore};
use crate::error::Result;

/// The discussions of each board, keyed by the board's own id (the `id`
/// in its file), each about one node, edge, lane or group of it and holding
/// its comments in the order they were written.
///
/// One of the concerns [`SessionStore`] gathers. A discussion is not tied to a
/// session: deleting the session a comment was written from leaves the
/// comment. A discussion's target is not checked against the board here — the
/// same board can differ between worktrees and branches — so a reader leaves
/// out the discussions whose target is not on the board as it reads it now.
///
/// It also keeps, per discussion, how far the person has read it: one person
/// uses a Delta server, so there is one such mark per discussion. A comment the
/// person writes moves the mark to it, so their own comments never leave a
/// discussion unread.
///
/// And it keeps whether the person resolved each discussion. An agent's comment
/// in a resolved discussion reopens it, so its answer is never left where the
/// person does not look.
#[async_trait]
pub trait DiscussionStore: Send + Sync {
    /// Start the discussion `discussion_id` on `target` of `board_id` with its
    /// first comment, stamped with the current time. `false`, writing nothing,
    /// when a discussion already has that id. A person's first comment leaves
    /// the discussion read by them.
    async fn start_discussion(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        target: &CommentTarget,
        first: NewComment<'_>,
    ) -> Result<bool>;

    /// Add `comment` to the end of the discussion `discussion_id` of
    /// `board_id`, stamped with the current time. `false`, writing nothing,
    /// when the board has no such discussion. A person's comment marks the
    /// discussion read by them up to it; an agent's reopens the discussion if
    /// it is resolved.
    async fn add_comment(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        comment: NewComment<'_>,
    ) -> Result<bool>;

    /// Every discussion of `board_id`, the one written in most recently first.
    async fn discussions(&self, board_id: &BoardId) -> Result<Vec<DiscussionSummary>>;

    /// The discussion `discussion_id` of `board_id` with all its comments,
    /// oldest first; `None` when the board has no such discussion.
    async fn discussion(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
    ) -> Result<Option<DiscussionRead>>;

    /// Mark the discussion `discussion_id` of `board_id` read by the person up
    /// to its newest comment. `false`, writing nothing, when the board has no
    /// such discussion.
    async fn mark_discussion_read(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
    ) -> Result<bool>;

    /// Resolve the discussion `discussion_id` of `board_id` (`resolved`), or
    /// reopen it. `false`, writing nothing, when the board has no such
    /// discussion. Resolving a resolved discussion, or reopening an unresolved
    /// one, changes nothing and answers `true`.
    async fn set_discussion_resolved(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        resolved: bool,
    ) -> Result<bool>;
}

#[async_trait]
impl DiscussionStore for Box<dyn SessionStore> {
    async fn start_discussion(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        target: &CommentTarget,
        first: NewComment<'_>,
    ) -> Result<bool> {
        (**self)
            .start_discussion(board_id, discussion_id, target, first)
            .await
    }

    async fn add_comment(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        comment: NewComment<'_>,
    ) -> Result<bool> {
        (**self).add_comment(board_id, discussion_id, comment).await
    }

    async fn discussions(&self, board_id: &BoardId) -> Result<Vec<DiscussionSummary>> {
        (**self).discussions(board_id).await
    }

    async fn discussion(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
    ) -> Result<Option<DiscussionRead>> {
        (**self).discussion(board_id, discussion_id).await
    }

    async fn mark_discussion_read(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
    ) -> Result<bool> {
        (**self).mark_discussion_read(board_id, discussion_id).await
    }

    async fn set_discussion_resolved(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        resolved: bool,
    ) -> Result<bool> {
        (**self)
            .set_discussion_resolved(board_id, discussion_id, resolved)
            .await
    }
}
