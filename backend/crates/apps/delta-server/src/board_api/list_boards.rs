//! `GET /board/boards` — the boards in the session's working directory.

use std::path::PathBuf;

use axum::extract::State;
use axum::{Extension, Json};

use delta_wire::board_api::WireBoardListResponse;

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::session_root::token_session_root;
use super::{board_listing, run_blocking, BoardApiError};

/// `GET /board/boards` — the `.board.json` files under the session's working
/// directory, each with its id and title or why it cannot be read. One
/// unreadable file is reported in its entry rather than failing the list.
pub(crate) async fn list_boards(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
) -> Result<Json<WireBoardListResponse>, BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    Ok(Json(list_boards_in(root).await?))
}

/// The board listing of the working directory `root`, shared by the agent's
/// and the browser's listing.
pub(super) async fn list_boards_in(root: PathBuf) -> Result<WireBoardListResponse, BoardApiError> {
    run_blocking(move || board_listing::list(&root)).await
}
