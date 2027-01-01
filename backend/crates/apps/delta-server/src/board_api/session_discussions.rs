//! `/api/sessions/{id}/board/discussions…` — the browser's reads and writes of
//! the discussions on one of a session's boards, as a person.
//!
//! Each runs what the agent's `/board/board/discussions…` runs
//! ([`Discussions`]), finding the session by the id in the path, behind
//! the per-run bearer token, rather than by a board token, and writing as
//! `person` with that session recorded. Resolving and reopening a discussion
//! are the person's alone, and have no route under `/board/`. Every write —
//! a comment, marking a discussion read, resolving or reopening one — is
//! announced as `board_comments_changed`, and every comment is also told to
//! the session's agent ([`tell_the_agent`]), on the conversation thread the
//! request names ([`NoticeThread`]), which the answer reports.

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;

use delta_usecase::SessionId;
use delta_wire::board_api::{
    WireDiscussion, WireSessionCommentRequest, WireSessionDiscussion, WireSessionDiscussionEntry,
    WireSessionDiscussionsResponse, WireSessionStartDiscussionRequest,
};

use crate::state::AppState;

use super::board_query::BoardQuery;
use super::comment_notice::{tell_the_agent, NoticeThread};
use super::discussions::Discussions;
use super::BoardApiError;

/// `GET /api/sessions/{id}/board/discussions?path=…` — the discussions as
/// `GET /board/board/discussions` lists them, each also saying whether it holds
/// an agent's comment the person has not read.
pub(crate) async fn list_session_discussions(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireSessionDiscussionsResponse>, BoardApiError> {
    let discussions = Discussions::for_person(&state, SessionId::from(id))
        .await?
        .list(&state, &query.path)
        .await?
        .iter()
        .map(|(discussion, target)| WireSessionDiscussionEntry::of(discussion, target))
        .collect();
    Ok(Json(WireSessionDiscussionsResponse { discussions }))
}

/// `POST /api/sessions/{id}/board/discussions?path=…` — start a discussion with
/// a person's first comment, as `POST /board/board/discussions` does for the
/// agent, and tell the session's agent of it on the conversation thread the
/// body names. `422` (`comment_refused`, `conversation_thread_not_found`) when
/// the session has no such conversation thread, with nothing written.
pub(crate) async fn start_session_discussion(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireSessionStartDiscussionRequest>,
) -> Result<Json<WireSessionDiscussion>, BoardApiError> {
    let session = SessionId::from(id);
    let discussions = Discussions::for_person(&state, session.clone()).await?;
    let (request, conversation_thread) = request.split();
    let notice_thread = NoticeThread::of(&state, &session, conversation_thread).await?;
    let discussion = discussions.start(&state, &query.path, request).await?;
    Ok(Json(
        told(&state, &session, notice_thread, &query.path, discussion).await,
    ))
}

/// `GET /api/sessions/{id}/board/discussions/{discussion_id}?path=…` — one
/// discussion with all its comments, as
/// `GET /board/board/discussions/{discussion_id}` answers it.
pub(crate) async fn get_session_discussion(
    State(state): State<AppState>,
    Path((id, discussion_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireDiscussion>, BoardApiError> {
    let discussions = Discussions::for_person(&state, SessionId::from(id)).await?;
    Ok(Json(
        discussions.read(&state, &query.path, discussion_id).await?,
    ))
}

/// `POST /api/sessions/{id}/board/discussions/{discussion_id}/comments?path=…`
/// — add a person's reply to the end of the discussion, as the agent's reply is
/// added, and tell the session's agent of it on the conversation thread the
/// body names. `409` (`discussion_resolved`) when the discussion is resolved,
/// and `422` (`comment_refused`, `conversation_thread_not_found`) when the
/// session has no such conversation thread, with nothing written.
pub(crate) async fn reply_to_session_discussion(
    State(state): State<AppState>,
    Path((id, discussion_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireSessionCommentRequest>,
) -> Result<Json<WireSessionDiscussion>, BoardApiError> {
    let session = SessionId::from(id);
    let discussions = Discussions::for_person(&state, session.clone()).await?;
    let (request, conversation_thread) = request.split();
    let notice_thread = NoticeThread::of(&state, &session, conversation_thread).await?;
    let discussion = discussions
        .reply(&state, &query.path, discussion_id, request)
        .await?;
    Ok(Json(
        told(&state, &session, notice_thread, &query.path, discussion).await,
    ))
}

/// `POST /api/sessions/{id}/board/discussions/{discussion_id}/read?path=…` —
/// mark the discussion read by the person up to its newest comment (`204`).
/// `404` as reading the discussion is.
pub(crate) async fn mark_session_discussion_read(
    State(state): State<AppState>,
    Path((id, discussion_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
) -> Result<StatusCode, BoardApiError> {
    let discussions = Discussions::for_person(&state, SessionId::from(id)).await?;
    discussions
        .mark_read(&state, &query.path, discussion_id)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /api/sessions/{id}/board/discussions/{discussion_id}/resolve?path=…` —
/// resolve the discussion for the person, answering it. `404` as reading the
/// discussion is.
pub(crate) async fn resolve_session_discussion(
    State(state): State<AppState>,
    Path((id, discussion_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireDiscussion>, BoardApiError> {
    let discussions = Discussions::for_person(&state, SessionId::from(id)).await?;
    Ok(Json(
        discussions
            .set_resolved(&state, &query.path, discussion_id, true)
            .await?,
    ))
}

/// `POST /api/sessions/{id}/board/discussions/{discussion_id}/reopen?path=…` —
/// reopen a resolved discussion, answering it. `404` as reading the discussion
/// is.
pub(crate) async fn reopen_session_discussion(
    State(state): State<AppState>,
    Path((id, discussion_id)): Path<(String, String)>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireDiscussion>, BoardApiError> {
    let discussions = Discussions::for_person(&state, SessionId::from(id)).await?;
    Ok(Json(
        discussions
            .set_resolved(&state, &query.path, discussion_id, false)
            .await?,
    ))
}

/// `discussion`, just written to by the person on the board at `path`, answered
/// once the agent of `session` has been told of the comment on
/// `notice_thread`.
async fn told(
    state: &AppState,
    session: &SessionId,
    notice_thread: NoticeThread,
    path: &str,
    discussion: WireDiscussion,
) -> WireSessionDiscussion {
    WireSessionDiscussion {
        discussion,
        agent_notice: tell_the_agent(state, session, notice_thread, path).await,
    }
}
