//! The working directory of the session a board request acts for.

use std::path::PathBuf;

use delta_usecase::{SessionId, SessionRecordStore};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::BoardApiError;

/// The working directory of the session an agent's board token was minted
/// for (`/board/*`).
///
/// A session that no longer exists answers `401`, as its token would after a
/// revoke.
pub(super) async fn token_session_root(
    state: &AppState,
    session: &BoardSession,
) -> Result<PathBuf, BoardApiError> {
    session_root(state, &session.0)
        .await?
        .ok_or(BoardApiError::SessionGone)
}

/// The working directory of the session the browser named in the path
/// (`/api/sessions/{id}/…`).
///
/// An unknown session answers `404`, as the other `/api/sessions/{id}/…`
/// routes do.
pub(super) async fn named_session_root(
    state: &AppState,
    session: SessionId,
) -> Result<PathBuf, BoardApiError> {
    session_root(state, &session)
        .await?
        .ok_or(BoardApiError::UnknownSession(session))
}

/// The canonical working directory of `session`: the one directory every board
/// path of the request is resolved below. `None` when no such session exists.
async fn session_root(
    state: &AppState,
    session: &SessionId,
) -> Result<Option<PathBuf>, BoardApiError> {
    let found = state
        .interactor()
        .store()
        .session(session)
        .await
        .map_err(|source| BoardApiError::SessionLookup {
            session: session.clone(),
            source,
        })?;
    let Some(found) = found else {
        return Ok(None);
    };
    tokio::fs::canonicalize(&found.cwd)
        .await
        .map(Some)
        .map_err(|source| BoardApiError::Io {
            path: PathBuf::from(&found.cwd),
            source,
        })
}
