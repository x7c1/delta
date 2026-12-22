//! `GET /board/board/threads/{thread_id}?path=…` — one comment thread.

use axum::extract::{Path, Query, State};
use axum::{Extension, Json};
use serde::Deserialize;

use delta_wire::board_api::WireCommentThread;

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::comment_threads::CommentThreads;
use super::BoardApiError;

/// `?path=<board path>[&all=true]`.
#[derive(Debug, Deserialize)]
pub(crate) struct CommentThreadQuery {
    path: String,
    /// Answer every comment, not only those from the agent's last one on.
    #[serde(default)]
    all: bool,
}

/// `GET /board/board/threads/{thread_id}?path=…` — the thread from the newest
/// comment this session's agent wrote in it on, oldest first, with how many
/// were left out before it; every comment with `all=true`, or when the agent
/// has written none. Nothing is recorded, so reading again answers the same. `404` when the board at `path` has no such
/// thread, or the thread's node or edge is not on the board now.
pub(crate) async fn get_comment_thread(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Path(thread_id): Path<String>,
    Query(query): Query<CommentThreadQuery>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let threads = CommentThreads::for_agent(&state, session).await?;
    let thread = if query.all {
        threads.read(&state, &query.path, thread_id).await?
    } else {
        threads
            .read_from_own_last(&state, &query.path, thread_id)
            .await?
    };
    Ok(Json(thread))
}
