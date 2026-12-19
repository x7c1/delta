//! `POST /board/board/threads/{thread_id}/comments?path=…` — the agent
//! replies in a comment thread.

use axum::extract::{Path, Query, State};
use axum::{Extension, Json};

use delta_model::{CommentAuthor, CommentThreadId};
use delta_usecase::{CommentThreadStore, NewComment};
use delta_wire::board_api::{WireCommentRequest, WireCommentThread};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_threads::{comment_body, read_thread};
use super::get_board::read_board_model_in;
use super::session_root::token_session_root;
use super::BoardApiError;

/// `POST /board/board/threads/{thread_id}/comments?path=…` — add the agent's
/// reply to the end of the thread, answering the thread.
///
/// Refused as reading the thread is (`404`) when the board at `path` has no
/// such thread or its node or edge is not on the board now, and as starting
/// one is (`422`) when the body is empty or too long.
pub(crate) async fn reply_to_comment_thread(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Path(thread_id): Path<String>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireCommentRequest>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let body = comment_body(request.body)?;
    let root = token_session_root(&state, &session).await?;
    let (board, _) = read_board_model_in(root, &query.path).await?;
    let thread_id = CommentThreadId::from(thread_id);
    // Checks the thread is there and its target still on the board.
    read_thread(&state, &board, thread_id.clone()).await?;
    let comment = NewComment {
        author: CommentAuthor::Agent,
        session_id: &session.0,
        body: &body,
    };
    let added = state
        .interactor()
        .store()
        .add_comment(&board.id, &thread_id, comment)
        .await
        .map_err(|source| BoardApiError::CommentStore {
            board: board.id.clone(),
            source,
        })?;
    if !added {
        return Err(BoardApiError::ThreadNotFound {
            thread: thread_id,
            detail: "the board has no such thread",
        });
    }
    Ok(Json(read_thread(&state, &board, thread_id).await?))
}
