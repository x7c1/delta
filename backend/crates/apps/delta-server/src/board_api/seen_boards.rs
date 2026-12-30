//! Recording that boards were seen, so that what the store keeps by a board's
//! id outlives the board's file only for as long as the board is still seen
//! somewhere (see `delta_usecase::SeenBoardStore`).

use delta_model::BoardId;
use delta_usecase::SeenBoardStore;

use crate::state::AppState;

/// Record that `board_ids` were seen — listed or opened — now. A failure is
/// logged and does not fail the request that saw them: the board was read
/// either way, and the next listing or read records it again.
pub(super) async fn note_seen(state: &AppState, board_ids: &[BoardId]) {
    if let Err(err) = state.interactor().store().mark_boards_seen(board_ids).await {
        tracing::error!(
            boards = board_ids.len(),
            error = %delta_usecase::with_causes(&err),
            "could not record that boards were seen, so their last-seen time stays as it was"
        );
    }
}
