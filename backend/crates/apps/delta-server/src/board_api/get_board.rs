//! `GET /board/board?path=…` — read a board.

use std::path::PathBuf;

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_model::Board;
use delta_usecase::BoardChangeStore;
use delta_wire::board_api::{WireBoard, WireBoardResponse};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::board_target::read_existing;
use super::comment_threads::shown_threads;
use super::session_root::token_session_root;
use super::{run_blocking, BoardApiError, BoardPath};

/// `GET /board/board?path=…` — the board at `path`, with its revision, how
/// many operations a person made on it since the session last read its
/// changes (`GET /board/board/changes`), and how many of its comment threads
/// await the agent's reply. Counting does not move the session's cursor.
pub(crate) async fn get_board(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
) -> Result<Json<WireBoardResponse>, BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    let (board, revision) = read_board_model_in(root, &query.path).await?;
    let board_id = board.id.clone();
    let unread = state
        .interactor()
        .store()
        .unread_board_changes(&session.0, &board_id)
        .await
        .map_err(|source| BoardApiError::ChangeHistory {
            board: board_id,
            source,
        })?;
    let awaiting = shown_threads(&state, &board)
        .await?
        .iter()
        .filter(|(thread, _)| thread.awaits_reply())
        .count();
    Ok(Json(WireBoardResponse {
        board: WireBoard::from(&board),
        revision,
        unread_changes: Some(u32::try_from(unread).unwrap_or(u32::MAX)),
        awaiting_replies: Some(u32::try_from(awaiting).unwrap_or(u32::MAX)),
    }))
}

/// The board at `raw_path` below the working directory `root`, with its
/// revision, shared by the agent's and the browser's read.
pub(super) async fn read_board_in(
    root: PathBuf,
    raw_path: &str,
) -> Result<WireBoardResponse, BoardApiError> {
    let (board, revision) = read_board_model_in(root, raw_path).await?;
    Ok(WireBoardResponse {
        board: WireBoard::from(&board),
        revision,
        unread_changes: None,
        awaiting_replies: None,
    })
}

/// The board at `raw_path` below the working directory `root` as the model
/// has it, with its revision; also what finds a board's id for its history
/// and its comment threads.
///
/// Takes no lock: a write replaces the file atomically, so this reads the
/// board before or after a concurrent change, never half of one.
pub(super) async fn read_board_model_in(
    root: PathBuf,
    raw_path: &str,
) -> Result<(Board, String), BoardApiError> {
    let path = BoardPath::parse(raw_path).map_err(BoardApiError::Path)?;
    run_blocking(move || read_existing(&root, &path)).await
}
