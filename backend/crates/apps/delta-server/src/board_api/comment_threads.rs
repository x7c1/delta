//! What the comment-thread endpoints share: which of a board's threads are
//! shown, and one thread read for the agent.
//!
//! A thread is not deleted when its node or edge leaves the board, since the
//! same board can differ between worktrees and branches; so every read checks
//! the target against the board as read now, and leaves out a thread whose
//! node or edge is not on it.

use delta_model::{Board, CommentBody, CommentTargetMention, CommentThreadId};
use delta_usecase::{CommentThreadStore, CommentThreadSummary};
use delta_wire::board_api::WireCommentThread;

use crate::state::AppState;

use super::BoardApiError;

/// The threads of `board` whose target it has now, each with that target
/// as the board names it: those awaiting the agent's reply first, then each
/// group the one written in most recently first.
pub(super) async fn shown_threads(
    state: &AppState,
    board: &Board,
) -> Result<Vec<(CommentThreadSummary, CommentTargetMention)>, BoardApiError> {
    let threads = state
        .interactor()
        .store()
        .comment_threads(&board.id)
        .await
        .map_err(|source| BoardApiError::CommentStore {
            board: board.id.clone(),
            source,
        })?;
    let mut shown: Vec<(CommentThreadSummary, CommentTargetMention)> = threads
        .into_iter()
        .filter_map(|thread| {
            let target = thread.target.mention(board)?;
            Some((thread, target))
        })
        .collect();
    // Stable, so each group keeps the store's most-recent-first order.
    shown.sort_by_key(|(thread, _)| !thread.awaits_reply());
    Ok(shown)
}

/// The thread `thread_id` of `board` with all its comments; `404` when the
/// board has no such thread, or the thread's target is not on it now.
pub(super) async fn read_thread(
    state: &AppState,
    board: &Board,
    thread_id: CommentThreadId,
) -> Result<WireCommentThread, BoardApiError> {
    let thread = state
        .interactor()
        .store()
        .comment_thread(&board.id, &thread_id)
        .await
        .map_err(|source| BoardApiError::CommentStore {
            board: board.id.clone(),
            source,
        })?
        .ok_or_else(|| BoardApiError::ThreadNotFound {
            thread: thread_id.clone(),
            detail: "the board has no such thread",
        })?;
    let target = thread
        .target
        .mention(board)
        .ok_or(BoardApiError::ThreadNotFound {
            thread: thread_id,
            detail: "its node or edge is not on the board",
        })?;
    Ok(WireCommentThread::of(&thread, &target))
}

/// `text` as a comment's body, or the `422` it is refused with.
pub(super) fn comment_body(text: String) -> Result<CommentBody, BoardApiError> {
    CommentBody::parse(text).map_err(BoardApiError::CommentBody)
}
