//! `POST /board/board/threads?path=…` — the agent starts a comment thread.

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_wire::board_api::{WireCommentThread, WireStartCommentThreadRequest};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_threads::CommentThreads;
use super::BoardApiError;

/// `POST /board/board/threads?path=…` — start a thread on a node, edge, lane
/// or group of the board at `path` with the agent's first comment, answering
/// the thread, and announce it as `board_comments_changed`.
///
/// A body that is empty or too long is refused (`422`, `comment_refused`), as
/// is a node, edge, lane or group the board does not have (`unknown_node` /
/// `unknown_edge` / `unknown_lane` / `unknown_group`, as an operation naming it is refused).
pub(crate) async fn start_comment_thread(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireStartCommentThreadRequest>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let threads = CommentThreads::for_agent(&state, session).await?;
    Ok(Json(threads.start(&state, &query.path, request).await?))
}
