//! `GET /board/board/discussions/{discussion_id}?path=…` — one discussion.

use axum::extract::{Path, Query, State};
use axum::{Extension, Json};
use serde::Deserialize;

use delta_wire::board_api::WireDiscussion;

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::discussions::Discussions;
use super::BoardApiError;

/// `?path=<board path>[&all=true]`.
#[derive(Debug, Deserialize)]
pub(crate) struct DiscussionQuery {
    path: String,
    /// Answer every comment, not only those from the agent's last one on.
    #[serde(default)]
    all: bool,
}

/// `GET /board/board/discussions/{discussion_id}?path=…` — the discussion from
/// the newest comment this session's agent wrote in it on, oldest first, with
/// how many were left out before it; every comment with `all=true`, or when the
/// agent has written none. Nothing is recorded, so reading again answers the
/// same. `404` when the board at `path` has no such discussion, or the
/// discussion's target is not on the board now.
pub(crate) async fn get_discussion(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Path(discussion_id): Path<String>,
    Query(query): Query<DiscussionQuery>,
) -> Result<Json<WireDiscussion>, BoardApiError> {
    let discussions = Discussions::for_agent(&state, session).await?;
    let discussion = if query.all {
        discussions.read(&state, &query.path, discussion_id).await?
    } else {
        discussions
            .read_from_own_last(&state, &query.path, discussion_id)
            .await?
    };
    Ok(Json(discussion))
}
