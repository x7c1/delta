//! The kept board layouts backing the board pane.

use rusqlite::{params, OptionalExtension};

use delta_model::{BoardId, BoardLayout};

use crate::error::Error;
use crate::time::now_iso8601;

use super::SqliteStore;

impl SqliteStore {
    pub(super) async fn board_layout(
        &self,
        board_id: &BoardId,
    ) -> std::result::Result<Option<BoardLayout>, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        let layout = conn
            .query_row(
                "SELECT engine, layout, updated_at FROM board_layout WHERE board_id = ?1",
                params![board_id.as_str()],
                |row| {
                    Ok(BoardLayout {
                        engine: row.get(0)?,
                        layout: row.get(1)?,
                        updated_at: row.get(2)?,
                    })
                },
            )
            .optional()
            .map_err(Error::from)?;
        Ok(layout)
    }

    pub(super) async fn put_board_layout(
        &self,
        board_id: &BoardId,
        engine: &str,
        layout: &str,
    ) -> std::result::Result<(), delta_usecase::Error> {
        let conn = self.conn.lock().await;
        conn.execute(
            "INSERT INTO board_layout (board_id, engine, layout, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (board_id) DO UPDATE SET
               engine = excluded.engine,
               layout = excluded.layout,
               updated_at = excluded.updated_at",
            params![board_id.as_str(), engine, layout, now_iso8601()],
        )
        .map_err(Error::from)?;
        Ok(())
    }
}
