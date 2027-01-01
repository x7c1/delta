//! `POST /board/board/discussions?path=…` — the agent starts a discussion.

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_wire::board_api::{WireDiscussion, WireStartDiscussionRequest};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::discussions::Discussions;
use super::BoardApiError;

/// `POST /board/board/discussions?path=…` — start a discussion on a node, edge,
/// lane or group of the board at `path` with the agent's first comment,
/// answering the discussion, and announce it as `board_comments_changed`.
///
/// A body that is empty or too long is refused (`422`, `comment_refused`), as
/// is a node, edge, lane or group the board does not have (`unknown_node` /
/// `unknown_edge` / `unknown_lane` / `unknown_group`, as an operation naming it
/// is refused).
pub(crate) async fn start_discussion(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireStartDiscussionRequest>,
) -> Result<Json<WireDiscussion>, BoardApiError> {
    let discussions = Discussions::for_agent(&state, session).await?;
    Ok(Json(discussions.start(&state, &query.path, request).await?))
}
