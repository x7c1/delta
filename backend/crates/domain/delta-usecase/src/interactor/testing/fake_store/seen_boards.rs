//! The boards seen.

use delta_model::BoardId;

use crate::error::Result;

use super::FakeStore;

impl FakeStore {
    pub(super) async fn mark_boards_seen(&self, board_ids: &[BoardId]) -> Result<()> {
        let mut g = self.inner.lock().unwrap();
        g.seen_boards.extend(board_ids.iter().cloned());
        Ok(())
    }

    /// Forgets nothing: the fake keeps no seen times, so no id has gone
    /// unseen for any period.
    pub(super) async fn forget_unseen_boards(&self, _unseen_days: i64) -> Result<u64> {
        Ok(0)
    }
}
