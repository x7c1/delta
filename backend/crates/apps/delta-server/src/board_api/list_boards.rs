//! `GET /board/boards` — the boards in the session's working directory.

use std::path::{Path, PathBuf};

use axum::extract::State;
use axum::{Extension, Json};

use delta_usecase::CreatedBoardStore;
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
    Ok(Json(list_boards_in(&state, root).await?))
}

/// The board listing of the working directory `root`, shared by the agent's
/// and the browser's listing: the boards its walk finds, and the boards Delta
/// created there that the walk does not reach (in a hidden directory, say).
///
/// The record of a created board whose file is gone is removed here; a
/// failure to remove it is logged and does not fail the listing, which leaves
/// the board out either way. Where the records cannot be read, the failure is
/// logged and the walk's boards are listed alone, as a subdirectory the walk
/// cannot read is skipped rather than failing the listing.
pub(super) async fn list_boards_in(
    state: &AppState,
    root: PathBuf,
) -> Result<WireBoardListResponse, BoardApiError> {
    let Some(workdir) = workdir_key(&root) else {
        return run_blocking(move || board_listing::list(&root)).await;
    };
    let store = state.interactor().store();
    let recorded = match store.created_boards(&workdir).await {
        Ok(recorded) => recorded,
        Err(err) => {
            tracing::error!(
                workdir = %workdir,
                error = %delta_usecase::with_causes(&err),
                "could not read the boards Delta created, so the listing shows the walked boards alone"
            );
            Vec::new()
        }
    };
    let (listing, gone) = run_blocking(move || {
        let mut listing = board_listing::list(&root)?;
        let gone = board_listing::add_recorded(&root, &mut listing, recorded);
        Ok((listing, gone))
    })
    .await?;
    for path in gone {
        if let Err(err) = store.forget_created_board(&workdir, &path).await {
            tracing::error!(
                workdir = %workdir,
                path = %path,
                error = %delta_usecase::with_causes(&err),
                "could not forget a board Delta created whose file is gone"
            );
        }
    }
    Ok(listing)
}

/// The key the boards Delta created in the working directory `root` are
/// recorded under: its canonical path as text. `None` (logged) for a path
/// that is not UTF-8, whose boards are then neither recorded nor added to
/// the listing.
pub(super) fn workdir_key(root: &Path) -> Option<String> {
    let key = root.to_str().map(str::to_owned);
    if key.is_none() {
        tracing::warn!(root = %root.display(), "the working directory is not UTF-8, so the boards Delta creates there are not recorded");
    }
    key
}
