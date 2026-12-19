//! One change of a board through Delta: the read-apply-write that the agent's
//! `POST /board/board/ops` and the browser's `POST /api/sessions/{id}/board/ops`
//! share, and the record of what it did.

use std::path::PathBuf;

use delta_model::{BoardId, BoardOp, OpDescription};
use delta_usecase::{BoardChangeAuthor, BoardChangeStore, SessionEvent, SessionId};
use delta_wire::board_api::{
    WireBoard, WireBoardApplied, WireBoardOpsRequest, WireBoardOpsResponse,
};

use crate::state::AppState;

use super::board_revision::revision_of;
use super::board_target::read_existing;
use super::uuid_id_mint::UuidIdMint;
use super::{run_blocking, BoardApiError, BoardPath};

/// One change of a board through Delta: the session it is made for, that
/// session's working directory and who makes it.
pub(super) struct BoardChange {
    pub(super) session: SessionId,
    pub(super) root: PathBuf,
    pub(super) author: BoardChangeAuthor,
}

impl BoardChange {
    /// Apply `request`'s operations to the board at `raw_path` below the
    /// working directory and write it, holding the board file's lock across
    /// the read, the apply and the write; then announce the write as
    /// [`SessionEvent::BoardChanged`] by this change's author, and record
    /// what each operation did under the board's id (see [`record`]). A
    /// refused batch writes, announces and records nothing.
    pub(super) async fn apply(
        self,
        state: &AppState,
        raw_path: &str,
        request: WireBoardOpsRequest,
    ) -> Result<WireBoardOpsResponse, BoardApiError> {
        let BoardChange {
            session,
            root,
            author,
        } = self;
        let path = BoardPath::parse(raw_path).map_err(BoardApiError::Path)?;
        let ops: Vec<BoardOp> = request.ops.into_iter().map(BoardOp::from).collect();
        let file = root.join(path.as_str());
        let held = state.board_locks().lock(file.clone()).await;
        let written = {
            let path = path.clone();
            run_blocking(move || {
                let (board, _) = read_existing(&root, &path)?;
                let (board, applied, described) = board
                    .apply_described(&ops, &mut UuidIdMint)
                    .map_err(BoardApiError::OpsRefused)?;
                let text = board_file::write(&file, &board).map_err(BoardApiError::from_write)?;
                let response = WireBoardOpsResponse {
                    board: WireBoard::from(&board),
                    applied: applied.iter().map(WireBoardApplied::from).collect(),
                    revision: revision_of(&text),
                };
                Ok((response, board.id, described))
            })
            .await
        };
        drop(held);
        let (response, board_id, described) = written?;
        state.broadcast([SessionEvent::BoardChanged {
            session_id: session.clone(),
            path: path.as_str().to_owned(),
            revision: response.revision.clone(),
            author,
        }]);
        record(state, &board_id, &session, author, &described).await;
        Ok(response)
    }
}

/// Record what a written batch did on the board `board_id`, so the agent can
/// later be told what a person changed (`GET /board/board/changes`).
///
/// Runs after the write, outside the board file's lock: the board has taken
/// the change already, so a failure to record is logged with its causes and
/// does not fail the request.
async fn record(
    state: &AppState,
    board_id: &BoardId,
    session: &SessionId,
    author: BoardChangeAuthor,
    described: &[OpDescription],
) {
    let recorded = state
        .interactor()
        .store()
        .record_board_changes(board_id, session, author, described)
        .await;
    if let Err(err) = recorded {
        tracing::error!(
            board = %board_id,
            session = %session,
            error = %delta_usecase::with_causes(&err),
            "could not record a board change"
        );
    }
}
