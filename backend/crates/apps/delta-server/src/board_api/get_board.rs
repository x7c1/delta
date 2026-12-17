//! `GET /board/board?path=…` — read a board.

use std::path::PathBuf;

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_wire::board_api::{WireBoard, WireBoardResponse};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::board_target::read_existing;
use super::session_root::token_session_root;
use super::{run_blocking, BoardApiError, BoardPath};

/// `GET /board/board?path=…` — the board at `path`, with its revision.
pub(crate) async fn get_board(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireBoardResponse>, BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    Ok(Json(read_board_in(root, &query.path).await?))
}

/// The board at `raw_path` below the working directory `root`, with its
/// revision, shared by the agent's and the browser's read.
///
/// Takes no lock: a write replaces the file atomically, so this reads the
/// board before or after a concurrent change, never half of one.
pub(super) async fn read_board_in(
    root: PathBuf,
    raw_path: &str,
) -> Result<WireBoardResponse, BoardApiError> {
    let path = BoardPath::parse(raw_path).map_err(BoardApiError::Path)?;
    let (board, revision) = run_blocking(move || read_existing(&root, &path)).await?;
    Ok(WireBoardResponse {
        board: WireBoard::from(&board),
        revision,
    })
}
