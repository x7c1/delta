//! `POST /board/board/threads/{thread_id}/comments?path=…` — the agent
//! replies in a comment thread.

use axum::extract::{Path, Query, State};
use axum::{Extension, Json};

use delta_wire::board_api::{WireCommentRequest, WireCommentThread};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_threads::CommentThreads;
use super::BoardApiError;

/// `POST /board/board/threads/{thread_id}/comments?path=…` — add the agent's
/// reply to the end of the thread, answering the thread, and announce it as
/// `board_comments_changed`.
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
    let threads = CommentThreads::for_agent(&state, session).await?;
    Ok(Json(
        threads
            .reply(&state, &query.path, thread_id, request)
            .await?,
    ))
}
