//! `POST /board/board/ops?path=…` — change a board.

use axum::extract::{Query, State};
use axum::{Extension, Json};

use delta_model::BoardOp;
use delta_usecase::SessionEvent;
use delta_wire::board_api::{
    WireBoard, WireBoardApplied, WireBoardOpsRequest, WireBoardOpsResponse,
};

use crate::board_auth_guard::BoardSession;
use crate::state::AppState;

use super::board_query::BoardQuery;
use super::board_revision::revision_of;
use super::board_target::read_existing;
use super::session_root::token_session_root;
use super::uuid_id_mint::UuidIdMint;
use super::{run_blocking, BoardApiError, BoardPath};

/// `POST /board/board/ops?path=…` — apply a batch of operations to the board
/// at `path` and write it, answering the board as written, what each
/// operation did and the revision of the file written.
///
/// The batch is atomic: when any operation is refused, the answer is `422`
/// with the failing operation's index and nothing is written. The board
/// file's lock is held across the read, the apply and the write, so a
/// concurrent change of the same board waits rather than being overwritten.
/// Once the lock is released, a written batch is announced as
/// [`SessionEvent::BoardChanged`]; a refused one announces nothing.
pub(crate) async fn apply_board_ops(
    State(state): State<AppState>,
    Extension(session): Extension<BoardSession>,
    Query(query): Query<BoardQuery>,
    Json(request): Json<WireBoardOpsRequest>,
) -> Result<Json<WireBoardOpsResponse>, BoardApiError> {
    let root = token_session_root(&state, &session).await?;
    let path = BoardPath::parse(&query.path).map_err(BoardApiError::Path)?;
    let ops: Vec<BoardOp> = request.ops.into_iter().map(BoardOp::from).collect();
    let file = root.join(path.as_str());
    let held = state.board_locks().lock(file.clone()).await;
    let response = {
        let path = path.clone();
        run_blocking(move || {
            let (board, _) = read_existing(&root, &path)?;
            let (board, applied) = board
                .apply(&ops, &mut UuidIdMint)
                .map_err(BoardApiError::OpsRefused)?;
            let text = board_file::write(&file, &board).map_err(BoardApiError::from_write)?;
            Ok(WireBoardOpsResponse {
                board: WireBoard::from(&board),
                applied: applied.iter().map(WireBoardApplied::from).collect(),
                revision: revision_of(&text),
            })
        })
        .await
    };
    drop(held);
    let response = response?;
    state.broadcast([SessionEvent::BoardChanged {
        session_id: session.0,
        path: path.as_str().to_owned(),
        revision: response.revision.clone(),
    }]);
    Ok(Json(response))
}
