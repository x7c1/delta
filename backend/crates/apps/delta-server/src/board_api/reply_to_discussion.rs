//! `POST /board/board/discussions/{discussion_id}/comments?path=…` — the agent
//! replies in a discussion.

use axum::extract::{Path, Query, State};
use axum::{Extension, Json};

use delta_wire::board_api::{WireCommentRequest, WireDiscussion};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::discussions::Discussions;
use super::BoardApiError;

/// `POST /board/board/discussions/{discussion_id}/comments?path=…` — add the
/// agent's reply to the end of the discussion, answering the discussion, and
/// announce it as `board_comments_changed`.
///
/// Refused as reading the discussion is (`404`) when the board at `path` has no
/// such discussion or its target is not on the board now, and as starting
/// one is (`422`) when the body is empty or too long.
pub(crate) async fn reply_to_discussion(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Path(discussion_id): Path<String>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireCommentRequest>,
) -> Result<Json<WireDiscussion>, BoardApiError> {
    let discussions = Discussions::for_agent(&state, session).await?;
    Ok(Json(
        discussions
            .reply(&state, &query.path, discussion_id, request)
            .await?,
    ))
}
