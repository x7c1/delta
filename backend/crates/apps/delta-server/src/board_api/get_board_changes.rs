//! `GET /board/board/changes?path=…` — what a person changed on a board since
//! the session last looked.

use axum::extract::{Query, State};
use axum::{Extension, Json};
use serde::Deserialize;

use delta_model::BoardId;
use delta_usecase::BoardChangeStore;
use delta_wire::board_api::{WireBoardChange, WireBoardChangesResponse};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::get_board::read_board_in;
use super::session_root::token_session_root;
use super::BoardApiError;

/// `?path=<board path>[&all=true]`.
#[derive(Debug, Deserialize)]
pub(crate) struct BoardChangesQuery {
    path: String,
    /// Include the agent's own operations, not only a person's.
    #[serde(default)]
    all: bool,
}

/// `GET /board/board/changes?path=…` — the operations a person made on the
/// board at `path` recorded after this session's cursor for the board,
/// oldest first (every author's with `all=true`), moving the cursor to the
/// newest operation recorded on the board.
///
/// The board is found by the id in its file, so a renamed or moved board
/// keeps its history: the file is read for that id, and a missing or
/// unreadable one is refused as `GET /board/board` refuses it. A session's
/// first read of a board answers the newest
/// [`FIRST_READ_BOARD_CHANGES`](delta_usecase::FIRST_READ_BOARD_CHANGES)
/// operations at most, with `truncated` set when older ones were left out.
pub(crate) async fn get_board_changes(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardChangesQuery>,
) -> Result<Json<WireBoardChangesResponse>, BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    let board = BoardId::from(read_board_in(root, &query.path).await?.board.id);
    let read = state
        .interactor()
        .store()
        .read_board_changes(&session.0, &board, query.all)
        .await
        .map_err(|source| BoardApiError::ChangeHistory { board, source })?;
    Ok(Json(WireBoardChangesResponse {
        changes: read.changes.iter().map(WireBoardChange::from).collect(),
        truncated: read.truncated,
    }))
}
