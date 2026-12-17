//! `/api/boards/{board_id}/layout` — the board pane's kept layout of a board.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::Json;

use delta_model::BoardId;
use delta_wire::rest::{WireBoardLayout, WireSaveBoardLayoutRequest};

use crate::state::AppState;

use super::ApiError;

/// `GET /api/boards/{board_id}/layout` — the layout the board pane last saved
/// for the board, as it saved it, or `404` when none is kept.
///
/// The board is named by its own id (the `id` in its file), which survives a
/// rename and a branch switch, so the layout follows the board across sessions
/// and worktrees. An id the board model would refuse is a `400`.
pub(crate) async fn get_board_layout(
    State(state): State<AppState>,
    Path(board_id): Path<String>,
) -> Result<Json<WireBoardLayout>, ApiError> {
    let board_id = parse_board_id(&board_id)?;
    let Some(kept) = state.interactor().board_layout(&board_id).await? else {
        return Err(ApiError::NotFound(format!(
            "no layout is kept for board {board_id}"
        )));
    };
    let wire = WireBoardLayout::try_from(kept).map_err(|err| {
        ApiError::Internal(format!(
            "the layout kept for board {board_id} is not a JSON object: {err}"
        ))
    })?;
    Ok(Json(wire))
}

/// `PUT /api/boards/{board_id}/layout` — keep the board pane's layout of the
/// board in place of any kept before (`204`). The last write wins.
///
/// The body's checks are the use case's (`400` when they fail); the layout
/// itself is opaque to the server.
pub(crate) async fn save_board_layout(
    State(state): State<AppState>,
    Path(board_id): Path<String>,
    Json(req): Json<WireSaveBoardLayoutRequest>,
) -> Result<StatusCode, ApiError> {
    let board_id = parse_board_id(&board_id)?;
    state
        .interactor()
        .save_board_layout(&board_id, &req.engine, &req.layout)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// The board id in the path, held to the rule a board's own id obeys.
fn parse_board_id(raw: &str) -> Result<BoardId, ApiError> {
    BoardId::parse(raw).map_err(|err| ApiError::BadRequest(err.to_string()))
}
