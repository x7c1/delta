//! `GET /board/board/threads?path=…` — the comment threads of a board.

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_wire::board_api::{WireCommentThreadEntry, WireCommentThreadsResponse};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_threads::CommentThreads;
use super::BoardApiError;

/// `GET /board/board/threads?path=…` — the comment threads on the nodes,
/// edges, lanes and groups the board at `path` has now, each with its target as
/// the board names it, those awaiting the agent's reply first. A thread whose
/// target is not on the board is left out.
pub(crate) async fn list_comment_threads(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireCommentThreadsResponse>, BoardApiError> {
    let threads = CommentThreads::for_agent(&state, session)
        .await?
        .list(&state, &query.path)
        .await?
        .iter()
        .map(|(thread, target)| WireCommentThreadEntry::of(thread, target))
        .collect();
    Ok(Json(WireCommentThreadsResponse { threads }))
}
