//! `POST /api/sessions/{id}/board/ops?path=…` — the browser's change of one
//! of a session's boards.

use axum::extract::{Path, Query, State};
use axum::Json;

use delta_usecase::{BoardChangeAuthor, SessionId};
use delta_wire::board_api::{WireBoardOpsRequest, WireBoardOpsResponse};

use crate::state::AppState;

use super::board_change::BoardChange;
use super::board_query::BoardQuery;
use super::session_root::named_session_root;
use super::BoardApiError;

/// `POST /api/sessions/{id}/board/ops?path=…` — apply a batch of operations
/// to the board at `path` in the session's working directory, as
/// `POST /board/board/ops` does, with the same refusals, the same atomic
/// batch and the same board-file lock. It finds the session by the id in the
/// path, behind the per-run bearer token, rather than by a board token, and
/// announces the write as a person's change.
pub(crate) async fn apply_session_board_ops(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireBoardOpsRequest>,
) -> Result<Json<WireBoardOpsResponse>, BoardApiError> {
    let session = SessionId::from(id);
    let root = named_session_root(&state, session.clone()).await?;
    let change = BoardChange {
        session,
        root,
        author: BoardChangeAuthor::Person,
    };
    Ok(Json(change.apply(&state, &query.path, request).await?))
}
