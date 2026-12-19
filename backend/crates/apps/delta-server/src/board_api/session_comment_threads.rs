//! `/api/sessions/{id}/board/threads…` — the browser's reads and writes of
//! the comment threads on one of a session's boards, as a person.
//!
//! Each runs what the agent's `/board/board/threads…` runs
//! ([`CommentThreads`]), finding the session by the id in the path, behind
//! the per-run bearer token, rather than by a board token, and writing as
//! `person` with that session recorded. Every write — a comment, or marking
//! a thread read — is announced as `board_comments_changed`.

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;

use delta_usecase::SessionId;
use delta_wire::board_api::{
    WireCommentRequest, WireCommentThread, WireSessionCommentThreadEntry,
    WireSessionCommentThreadsResponse, WireStartCommentThreadRequest,
};

use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_threads::CommentThreads;
use super::BoardApiError;

/// `GET /api/sessions/{id}/board/threads?path=…` — the threads as
/// `GET /board/board/threads` lists them, each also saying whether it holds
/// an agent's comment the person has not read.
pub(crate) async fn list_session_comment_threads(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireSessionCommentThreadsResponse>, BoardApiError> {
    let threads = CommentThreads::for_person(&state, SessionId::from(id))
        .await?
        .list(&state, &query.path)
        .await?
        .iter()
        .map(|(thread, target)| WireSessionCommentThreadEntry::of(thread, target))
        .collect();
    Ok(Json(WireSessionCommentThreadsResponse { threads }))
}

/// `POST /api/sessions/{id}/board/threads?path=…` — start a thread with a
/// person's first comment, as `POST /board/board/threads` does for the agent.
pub(crate) async fn start_session_comment_thread(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireStartCommentThreadRequest>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let threads = CommentThreads::for_person(&state, SessionId::from(id)).await?;
    Ok(Json(threads.start(&state, &query.path, request).await?))
}

/// `GET /api/sessions/{id}/board/threads/{thread_id}?path=…` — one thread
/// with all its comments, as `GET /board/board/threads/{thread_id}` answers
/// it.
pub(crate) async fn get_session_comment_thread(
    State(state): State<AppState>,
    Path((id, thread_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let threads = CommentThreads::for_person(&state, SessionId::from(id)).await?;
    Ok(Json(threads.read(&state, &query.path, thread_id).await?))
}

/// `POST /api/sessions/{id}/board/threads/{thread_id}/comments?path=…` — add
/// a person's reply to the end of the thread, as the agent's reply is added.
pub(crate) async fn reply_to_session_comment_thread(
    State(state): State<AppState>,
    Path((id, thread_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireCommentRequest>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let threads = CommentThreads::for_person(&state, SessionId::from(id)).await?;
    Ok(Json(
        threads
            .reply(&state, &query.path, thread_id, request)
            .await?,
    ))
}

/// `POST /api/sessions/{id}/board/threads/{thread_id}/read?path=…` — mark
/// the thread read by the person up to its newest comment (`204`). `404` as
/// reading the thread is.
pub(crate) async fn mark_session_comment_thread_read(
    State(state): State<AppState>,
    Path((id, thread_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
) -> Result<StatusCode, BoardApiError> {
    let threads = CommentThreads::for_person(&state, SessionId::from(id)).await?;
    threads.mark_read(&state, &query.path, thread_id).await?;
    Ok(StatusCode::NO_CONTENT)
}
