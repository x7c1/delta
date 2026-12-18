//! `POST /board/board/ops?path=…` — an agent's change of a board.

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_usecase::BoardChangeAuthor;
use delta_wire::board_api::{WireBoardOpsRequest, WireBoardOpsResponse};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_change::BoardChange;
use super::board_query::BoardQuery;
use super::session_root::token_session_root;
use super::BoardApiError;

/// `POST /board/board/ops?path=…` — apply a batch of operations to the board
/// at `path` and write it, answering the board as written, what each
/// operation did and the revision of the file written.
///
/// The batch is atomic: when any operation is refused, the answer is `422`
/// with the failing operation's index and nothing is written. The board
/// file's lock is held across the read, the apply and the write, so a
/// concurrent change of the same board waits rather than being overwritten.
/// Once the lock is released, a written batch is announced as
/// [`SessionEvent::BoardChanged`](delta_usecase::SessionEvent::BoardChanged)
/// by the agent; a refused one announces nothing.
pub(crate) async fn apply_board_ops(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireBoardOpsRequest>,
) -> Result<Json<WireBoardOpsResponse>, BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    let change = BoardChange {
        session: session.0,
        root,
        author: BoardChangeAuthor::Agent,
    };
    Ok(Json(change.apply(&state, &query.path, request).await?))
}
