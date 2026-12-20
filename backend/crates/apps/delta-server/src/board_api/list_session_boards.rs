//! `GET /api/sessions/{id}/boards` — the browser's listing of a session's
//! boards.

use axum::extract::{Path, State};
use axum::Json;

use delta_usecase::SessionId;
use delta_wire::board_api::WireBoardListResponse;

use crate::state::AppState;

use super::list_boards::list_boards_in;
use super::session_root::named_session_root;
use super::BoardApiError;

/// `GET /api/sessions/{id}/boards` — the boards in the session's working
/// directory, listed as `GET /board/boards` lists them.
///
/// It differs from the agent's listing only in how it finds the session: by
/// the id in the path, behind the per-run bearer token, rather than by a
/// board token.
pub(crate) async fn list_session_boards(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<WireBoardListResponse>, BoardApiError> {
    let root = named_session_root(&state, SessionId::from(id)).await?;
    Ok(Json(list_boards_in(&state, root).await?))
}
