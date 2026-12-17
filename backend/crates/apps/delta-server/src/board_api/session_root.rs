//! The working directory of the session a board request acts for.

use std::path::PathBuf;

use delta_usecase::SessionRecordStore;

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::BoardApiError;

/// The canonical working directory of `session`: the one directory every board
/// path of the request is resolved below.
///
/// A session that no longer exists answers `401`, as its token would after a
/// revoke.
pub(super) async fn session_root(
    state: &AppState,
    session: &BoardSession,
) -> Result<PathBuf, BoardApiError> {
    let found = state
        .interactor()
        .store()
        .session(&session.0)
        .await
        .map_err(|source| BoardApiError::SessionLookup {
            session: session.0.clone(),
            source,
        })?;
    let Some(found) = found else {
        return Err(BoardApiError::SessionGone);
    };
    tokio::fs::canonicalize(&found.cwd)
        .await
        .map_err(|source| BoardApiError::Io {
            path: PathBuf::from(&found.cwd),
            source,
        })
}
