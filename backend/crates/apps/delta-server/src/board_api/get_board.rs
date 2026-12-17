//! `GET /board/board?path=…` — read a board.

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_wire::board_api::WireBoard;

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::board_target::read_existing;
use super::session_root::session_root;
use super::{run_blocking, BoardApiError, BoardPath};

/// `GET /board/board?path=…` — the board at `path`.
///
/// Takes no lock: a write replaces the file atomically, so this reads the
/// board before or after a concurrent change, never half of one.
pub(crate) async fn get_board(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireBoard>, BoardApiError> {
    let root = session_root(&state, &session).await?;
    let path = BoardPath::parse(&query.path).map_err(BoardApiError::Path)?;
    let board = run_blocking(move || read_existing(&root, &path)).await?;
    Ok(Json(WireBoard::from(&board)))
}
