//! `GET /board/board/threads/{thread_id}?path=…` — one comment thread.

use axum::extract::{Path, Query, State};
use axum::{Extension, Json};

use delta_wire::board_api::WireCommentThread;

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_threads::CommentThreads;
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
    let threads = CommentThreads::for_agent(&state, session).await?;
    Ok(Json(threads.read(&state, &query.path, thread_id).await?))
}
