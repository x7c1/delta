//! Kept board layouts.

use delta_model::{BoardId, BoardLayout};

use crate::error::Result;

use super::{FakeStore, FAKE_UPDATED_AT};

impl FakeStore {
    pub(super) async fn board_layout(&self, board_id: &BoardId) -> Result<Option<BoardLayout>> {
        let g = self.inner.lock().unwrap();
        Ok(g.board_layouts.get(board_id).cloned())
    }

    pub(super) async fn put_board_layout(
        &self,
        board_id: &BoardId,
        engine: &str,
        layout: &str,
    ) -> Result<()> {
        let mut g = self.inner.lock().unwrap();
        g.board_layouts.insert(
            board_id.clone(),
            BoardLayout {
                engine: engine.to_owned(),
                layout: layout.to_owned(),
                updated_at: FAKE_UPDATED_AT.to_owned(),
            },
        );
        Ok(())
    }
}
