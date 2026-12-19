//! `GET /board/board/threads/{thread_id}?path=…` — one comment thread.

use axum::extract::{Path, Query, State};
use axum::{Extension, Json};

use delta_wire::board_api::WireCommentThread;

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_threads::read_thread;
use super::get_board::read_board_model_in;
use super::session_root::token_session_root;
use super::BoardApiError;

/// `GET /board/board/threads/{thread_id}?path=…` — the thread with all its
/// comments, oldest first. `404` when the board at `path` has no such
/// thread, or the thread's node or edge is not on the board now.
pub(crate) async fn get_comment_thread(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Path(thread_id): Path<String>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    let (board, _) = read_board_model_in(root, &query.path).await?;
    Ok(Json(read_thread(&state, &board, thread_id.into()).await?))
}
