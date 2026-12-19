//! `GET /board/board?path=…` — read a board.

use std::path::PathBuf;

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_model::BoardId;
use delta_usecase::BoardChangeStore;
use delta_wire::board_api::{WireBoard, WireBoardResponse};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::board_target::read_existing;
use super::session_root::token_session_root;
use super::{run_blocking, BoardApiError, BoardPath};

/// `GET /board/board?path=…` — the board at `path`, with its revision and
/// how many operations a person made on it since the session last read its
/// changes (`GET /board/board/changes`). Counting does not move the
/// session's cursor.
pub(crate) async fn get_board(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireBoardResponse>, BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    let mut response = read_board_in(root, &query.path).await?;
    let board = BoardId::from(response.board.id.clone());
    let unread = state
        .interactor()
        .store()
        .unread_board_changes(&session.0, &board)
        .await
        .map_err(|source| BoardApiError::ChangeHistory { board, source })?;
    response.unread_changes = Some(u32::try_from(unread).unwrap_or(u32::MAX));
    Ok(Json(response))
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
        unread_changes: None,
    })
}
