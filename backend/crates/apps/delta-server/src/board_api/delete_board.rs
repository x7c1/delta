//! `DELETE /board/board?path=…` and `DELETE /api/sessions/{id}/board?path=…`
//! — deleting a board file, by the agent or by a person.

use std::path::PathBuf;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Extension;

use delta_usecase::{BoardChangeAuthor, SessionEvent, SessionId};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_presence::BoardPresence;
use super::board_query::BoardQuery;
use super::board_target::locate;
use super::session_root::{named_session_root, token_session_root};
use super::{run_blocking, BoardApiError, BoardPath};

/// `DELETE /board/board?path=…` — the agent deletes the board file at `path`
/// (see [`delete_board_file`]), and answers `204`.
pub(crate) async fn delete_board(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
) -> Result<StatusCode, BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    delete_board_file(
        &state,
        session.0,
        root,
        &query.path,
        BoardChangeAuthor::Agent,
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `DELETE /api/sessions/{id}/board?path=…` — a person deletes the board
/// file at `path` in the session's working directory, as
/// `DELETE /board/board` does for the agent, and answers `204`. It finds the
/// session by the id in the path, behind the per-run bearer token.
pub(crate) async fn delete_session_board(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<BoardQuery>,
) -> Result<StatusCode, BoardApiError> {
    let session = SessionId::from(id);
    let root = named_session_root(&state, session.clone()).await?;
    delete_board_file(
        &state,
        session,
        root,
        &query.path,
        BoardChangeAuthor::Person,
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Remove the board file at `raw_path` below the working directory `root`,
/// holding the board file's lock as a write does, then announce it as
/// [`SessionEvent::BoardDeleted`] by `author`.
///
/// The path is checked as every board request checks it (it must end in
/// `.board.json`, stay below `root` and pass through no symbolic link), and
/// `404` answers unless a regular file is there; a refused delete removes and
/// announces nothing. A file that is not a readable board is removed all the
/// same, since the listing shows it too.
///
/// Only that one file is removed. Nothing kept by the board's id is touched —
/// its comment threads, layout, change log and read positions — because a
/// board with the same id can live on in another worktree or branch, and a
/// file restored (with git, say) brings them back.
async fn delete_board_file(
    state: &AppState,
    session: SessionId,
    root: PathBuf,
    raw_path: &str,
    author: BoardChangeAuthor,
) -> Result<(), BoardApiError> {
    let path = BoardPath::parse(raw_path).map_err(BoardApiError::Path)?;
    let file = root.join(path.as_str());
    let held = state.board_locks().lock(file.clone()).await;
    let removed = {
        let path = path.clone();
        run_blocking(move || {
            match locate(&root, &path)? {
                BoardPresence::File => {}
                BoardPresence::NotAFile => {
                    return Err(BoardApiError::NotFound {
                        path,
                        detail: "it is not a regular file",
                    })
                }
                BoardPresence::Missing { .. } => {
                    return Err(BoardApiError::NotFound {
                        path,
                        detail: "no file is there",
                    })
                }
            }
            std::fs::remove_file(&file).map_err(|source| BoardApiError::Io { path: file, source })
        })
        .await
    };
    drop(held);
    removed?;
    state.broadcast([SessionEvent::BoardDeleted {
        session_id: session,
        path: path.as_str().to_owned(),
        author,
    }]);
    Ok(())
}
