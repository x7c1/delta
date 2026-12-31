//! `/api/sessions/{id}/board/threads…` — the browser's reads and writes of
//! the comment threads on one of a session's boards, as a person.
//!
//! Each runs what the agent's `/board/board/threads…` runs
//! ([`CommentThreads`]), finding the session by the id in the path, behind
//! the per-run bearer token, rather than by a board token, and writing as
//! `person` with that session recorded. Resolving and reopening a thread
//! are the person's alone, and have no route under `/board/`. Every write —
//! a comment, marking a thread read, resolving or reopening one — is
//! announced as `board_comments_changed`, and every comment is also told to
//! the session's agent ([`tell_the_agent`]), on the conversation thread the
//! request names ([`NoticeThread`]), which the answer reports.

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;

use delta_usecase::SessionId;
use delta_wire::board_api::{
    WireCommentThread, WireSessionCommentRequest, WireSessionCommentThread,
    WireSessionCommentThreadEntry, WireSessionCommentThreadsResponse,
    WireSessionStartCommentThreadRequest,
};

use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_notice::{tell_the_agent, NoticeThread};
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
/// person's first comment, as `POST /board/board/threads` does for the agent,
/// and tell the session's agent of it on the conversation thread the body
/// names. `422` (`comment_refused`, `conversation_thread_not_found`) when the
/// session has no such conversation thread, with nothing written.
pub(crate) async fn start_session_comment_thread(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireSessionStartCommentThreadRequest>,
) -> Result<Json<WireSessionCommentThread>, BoardApiError> {
    let session = SessionId::from(id);
    let threads = CommentThreads::for_person(&state, session.clone()).await?;
    let (request, conversation_thread) = request.split();
    let notice_thread = NoticeThread::of(&state, &session, conversation_thread).await?;
    let thread = threads.start(&state, &query.path, request).await?;
    Ok(Json(
        told(&state, &session, notice_thread, &query.path, thread).await,
    ))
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
/// a person's reply to the end of the thread, as the agent's reply is added,
/// and tell the session's agent of it on the conversation thread the body
/// names. `409` (`thread_resolved`) when the thread is resolved, and `422`
/// (`comment_refused`, `conversation_thread_not_found`) when the session has no
/// such conversation thread, with nothing written.
pub(crate) async fn reply_to_session_comment_thread(
    State(state): State<AppState>,
    Path((id, thread_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireSessionCommentRequest>,
) -> Result<Json<WireSessionCommentThread>, BoardApiError> {
    let session = SessionId::from(id);
    let threads = CommentThreads::for_person(&state, session.clone()).await?;
    let (request, conversation_thread) = request.split();
    let notice_thread = NoticeThread::of(&state, &session, conversation_thread).await?;
    let thread = threads
        .reply(&state, &query.path, thread_id, request)
        .await?;
    Ok(Json(
        told(&state, &session, notice_thread, &query.path, thread).await,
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

/// `POST /api/sessions/{id}/board/threads/{thread_id}/resolve?path=…` —
/// resolve the thread for the person, answering it. `404` as reading the
/// thread is.
pub(crate) async fn resolve_session_comment_thread(
    State(state): State<AppState>,
    Path((id, thread_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let threads = CommentThreads::for_person(&state, SessionId::from(id)).await?;
    Ok(Json(
        threads
            .set_resolved(&state, &query.path, thread_id, true)
            .await?,
    ))
}

/// `POST /api/sessions/{id}/board/threads/{thread_id}/reopen?path=…` —
/// reopen a resolved thread, answering it. `404` as reading the thread is.
pub(crate) async fn reopen_session_comment_thread(
    State(state): State<AppState>,
    Path((id, thread_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireCommentThread>, BoardApiError> {
    let threads = CommentThreads::for_person(&state, SessionId::from(id)).await?;
    Ok(Json(
        threads
            .set_resolved(&state, &query.path, thread_id, false)
            .await?,
    ))
}

/// `thread`, just written to by the person on the board at `path`, answered
/// once the agent of `session` has been told of the comment on
/// `notice_thread`.
async fn told(
    state: &AppState,
    session: &SessionId,
    notice_thread: NoticeThread,
    path: &str,
    thread: WireCommentThread,
) -> WireSessionCommentThread {
    WireSessionCommentThread {
        thread,
        agent_notice: tell_the_agent(state, session, notice_thread, path).await,
    }
}
