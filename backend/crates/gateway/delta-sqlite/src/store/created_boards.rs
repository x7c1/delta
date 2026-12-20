//! The boards Delta created, backing the board listing.

use rusqlite::params;

use crate::error::Error;
use crate::time::now_iso8601;

use super::SqliteStore;

impl SqliteStore {
    pub(super) async fn record_created_board(
        &self,
        workdir: &str,
        path: &str,
    ) -> std::result::Result<(), delta_usecase::Error> {
        let conn = self.conn.lock().await;
        conn.execute(
            "INSERT INTO created_board (workdir, path, created_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT (workdir, path) DO NOTHING",
            params![workdir, path, now_iso8601()],
        )
        .map_err(Error::from)?;
        Ok(())
    }

    pub(super) async fn created_boards(
        &self,
        workdir: &str,
    ) -> std::result::Result<Vec<String>, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        let mut stmt = conn
            .prepare("SELECT path FROM created_board WHERE workdir = ?1 ORDER BY path")
            .map_err(Error::from)?;
        let paths = stmt
            .query_map(params![workdir], |row| row.get(0))
            .map_err(Error::from)?
            .collect::<rusqlite::Result<Vec<String>>>()
            .map_err(Error::from)?;
        Ok(paths)
    }

    pub(super) async fn forget_created_board(
        &self,
        workdir: &str,
        path: &str,
    ) -> std::result::Result<(), delta_usecase::Error> {
        let conn = self.conn.lock().await;
        conn.execute(
            "DELETE FROM created_board WHERE workdir = ?1 AND path = ?2",
            params![workdir, path],
        )
        .map_err(Error::from)?;
        Ok(())
    }
}
