//! `GET /board/board/discussions?path=…` — the discussions of a board.

use axum::extract::{Query, State};
use axum::{Extension, Json};
use serde::Deserialize;

use delta_wire::board_api::{WireDiscussionEntry, WireDiscussionsResponse};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::discussions::Discussions;
use super::BoardApiError;

/// `?path=<board path>[&all=true]`.
#[derive(Debug, Deserialize)]
pub(crate) struct DiscussionsQuery {
    path: String,
    /// List the discussions the person resolved too.
    #[serde(default)]
    all: bool,
}

/// `GET /board/board/discussions?path=…` — the discussions on the nodes,
/// edges, lanes and groups the board at `path` has now, each with its target as
/// the board names it, those awaiting the agent's reply first. A discussion
/// whose target is not on the board is left out, and so is one the person
/// resolved unless `all=true`.
pub(crate) async fn list_discussions(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<DiscussionsQuery>,
) -> Result<Json<WireDiscussionsResponse>, BoardApiError> {
    let discussions = Discussions::for_agent(&state, session)
        .await?
        .list(&state, &query.path)
        .await?
        .iter()
        .filter(|(discussion, _)| query.all || !discussion.resolved)
        .map(|(discussion, target)| WireDiscussionEntry::of(discussion, target))
        .collect();
    Ok(Json(WireDiscussionsResponse { discussions }))
}
