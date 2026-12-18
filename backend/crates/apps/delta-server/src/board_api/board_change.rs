//! One change of a board through Delta: the read-apply-write that the agent's
//! `POST /board/board/ops` and the browser's `POST /api/sessions/{id}/board/ops`
//! share.

use std::path::PathBuf;

use delta_model::BoardOp;
use delta_usecase::{BoardChangeAuthor, SessionEvent, SessionId};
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
    /// [`SessionEvent::BoardChanged`] by this change's author. A refused
    /// batch writes and announces nothing.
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
            session_id: session,
            path: path.as_str().to_owned(),
            revision: response.revision.clone(),
            author,
        }]);
        Ok(response)
    }
}
