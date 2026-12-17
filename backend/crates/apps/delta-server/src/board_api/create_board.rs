//! `POST /board/boards` — create a board.

use axum::extract::State;
use axum::http::StatusCode;
use axum::{Extension, Json};

use delta_model::{Board, BoardId, IdMint};
use delta_wire::board_api::{WireBoard, WireCreateBoardRequest};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_presence::BoardPresence;
use super::board_target::locate;
use super::session_root::session_root;
use super::uuid_id_mint::UuidIdMint;
use super::{run_blocking, BoardApiError, BoardPath};

/// `POST /board/boards` — create an empty board titled `title` at `path`,
/// with a minted id (`b-<token>`), and answer it with `201`.
///
/// Refused with `409` when anything is at `path` already, and with `400` when
/// the directory it would go in does not exist (no directory is created). The
/// board file's lock is held from the check to the write, so two creates of
/// one path cannot both succeed.
pub(crate) async fn create_board(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Json(request): Json<WireCreateBoardRequest>,
) -> Result<(StatusCode, Json<WireBoard>), BoardApiError> {
    let root = session_root(&state, &session).await?;
    let path = BoardPath::parse(&request.path).map_err(BoardApiError::Path)?;
    let file = root.join(path.as_str());
    let _held = state.board_locks().lock(file.clone()).await;
    let board = run_blocking(move || {
        match locate(&root, &path)? {
            BoardPresence::Missing {
                parent_exists: true,
            } => {}
            BoardPresence::Missing {
                parent_exists: false,
            } => return Err(BoardApiError::ParentMissing(path)),
            BoardPresence::File | BoardPresence::NotAFile => {
                return Err(BoardApiError::Exists(path))
            }
        }
        let id = BoardId::from(format!("b-{}", UuidIdMint.fresh_token()));
        let board = Board::new(id, request.title).map_err(BoardApiError::Invalid)?;
        board_file::write(&file, &board).map_err(BoardApiError::from_write)?;
        Ok(board)
    })
    .await?;
    Ok((StatusCode::CREATED, Json(WireBoard::from(&board))))
}
