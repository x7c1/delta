//! `POST /board/boards` — create a board.

use axum::extract::State;
use axum::http::StatusCode;
use axum::{Extension, Json};

use delta_model::{Board, BoardId, IdMint};
use delta_usecase::{BoardChangeAuthor, CreatedBoardStore, SessionEvent};
use delta_wire::board_api::{WireBoard, WireCreateBoardRequest};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_presence::BoardPresence;
use super::board_revision::revision_of;
use super::board_target::locate;
use super::list_boards::workdir_key;
use super::session_root::token_session_root;
use super::uuid_id_mint::UuidIdMint;
use super::{run_blocking, BoardApiError, BoardPath};

/// `POST /board/boards` — create an empty board titled `title` at `path`,
/// with a minted id (`b-<token>`), and answer it with `201`.
///
/// Refused with `409` when anything is at `path` already, and with `400` when
/// the directory it would go in does not exist (no directory is created). The
/// board file's lock is held from the check to the write, so two creates of
/// one path cannot both succeed. Once the lock is released, the new board is
/// announced as [`SessionEvent::BoardChanged`] by the agent; a refused create
/// announces nothing.
///
/// The new board is recorded as one Delta created, so the board listing shows
/// it even where its walk does not reach (a hidden directory such as
/// `.tmp/`). The record is written after the board, and a failure to write it
/// is logged and does not fail the request.
pub(crate) async fn create_board(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Json(request): Json<WireCreateBoardRequest>,
) -> Result<(StatusCode, Json<WireBoard>), BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    let workdir = workdir_key(&root);
    let path = BoardPath::parse(&request.path).map_err(BoardApiError::Path)?;
    let file = root.join(path.as_str());
    let held = state.board_locks().lock(file.clone()).await;
    let created = {
        let path = path.clone();
        run_blocking(move || {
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
            let text = board_file::write(&file, &board).map_err(BoardApiError::from_write)?;
            Ok((board, revision_of(&text)))
        })
        .await
    };
    drop(held);
    let (board, revision) = created?;
    if let Some(workdir) = workdir {
        record_created(&state, &workdir, &path).await;
    }
    state.broadcast([SessionEvent::BoardChanged {
        session_id: session.0,
        path: path.as_str().to_owned(),
        revision,
        author: BoardChangeAuthor::Agent,
    }]);
    Ok((StatusCode::CREATED, Json(WireBoard::from(&board))))
}

/// Record the board Delta created at `path` below `workdir`, logging a
/// failure: the board is written already.
async fn record_created(state: &AppState, workdir: &str, path: &BoardPath) {
    let recorded = state
        .interactor()
        .store()
        .record_created_board(workdir, path.as_str())
        .await;
    if let Err(err) = recorded {
        tracing::error!(
            workdir = %workdir,
            path = %path,
            error = %delta_usecase::with_causes(&err),
            "could not record a board Delta created"
        );
    }
}
