//! Session rows started from a repository Delta has no clone of yet: the
//! preparing row inserted while the clone runs, the launch that turns it into
//! a spawning row, and the boot-time sweep of preparations a previous process
//! left behind.

use rusqlite::params;

use delta_model::{Session, SessionId, ThreadId};
use delta_usecase::{PreparingSession, SpawningSession};

use crate::error::Error;
use crate::time::now_created_and_opened;

use super::super::{ensure_main_thread, SqliteStore};
use super::query_session_by_id;

impl SqliteStore {
    pub(in crate::store) async fn insert_preparing_session(
        &self,
        preparing: PreparingSession<'_>,
    ) -> std::result::Result<(Session, ThreadId), delta_usecase::Error> {
        let PreparingSession {
            id,
            clone_path,
            repository,
            provider,
            pull_request_number,
        } = preparing;
        let slug = repository.slug();
        let conn = self.conn.lock().await;
        let (now, opened_at) = now_created_and_opened();
        // `'spawning'` with the awaited repository set: the row reads
        // `preparing` (see `STATUS_EXPR`). The clone's path stands in for the
        // launch directory until the launch writes the worktree's. The session
        // is opened as it is created; the launch later leaves `opened_at` be.
        conn.execute(
            "INSERT INTO session
             (id, cwd, transcript_path, title, status, created_at, opened_at,
              requested_workdir, repository_display_name, provider, pull_request_number,
              awaited_repository)
             VALUES (?1, ?2, NULL, NULL, 'spawning', ?3, ?7, ?2, ?4, ?5, ?6, ?4)",
            params![
                id.as_str(),
                clone_path,
                now,
                slug,
                provider.as_str(),
                pull_request_number,
                opened_at,
            ],
        )
        .map_err(Error::from)?;
        let main_id = ensure_main_thread(&conn, id, &now)?;
        let session = query_session_by_id(&conn, id)?.ok_or_else(|| {
            delta_usecase::Error::Internal(format!("the session {id} vanished as it was inserted"))
        })?;
        Ok((session, main_id))
    }

    pub(in crate::store) async fn launch_prepared_session(
        &self,
        spawning: SpawningSession<'_>,
    ) -> std::result::Result<(), delta_usecase::Error> {
        let SpawningSession {
            id,
            cwd,
            branch_at_launch,
            repo_root,
            requested_workdir,
            repository_display_name,
            provider,
            pull_request_number,
        } = spawning;
        let conn = self.conn.lock().await;
        // The launch's snapshot replaces the placeholders the preparing row
        // held, and clearing the awaited repository is what makes it read
        // `spawning`. Keyed on the row still preparing, so a row settled
        // meanwhile is left alone.
        conn.execute(
            "UPDATE session
             SET cwd = ?2, branch_at_launch = ?3, repo_root = ?4, requested_workdir = ?5,
                 repository_display_name = ?6, provider = ?7, pull_request_number = ?8,
                 awaited_repository = NULL
             WHERE id = ?1 AND status = 'spawning' AND awaited_repository IS NOT NULL",
            params![
                id.as_str(),
                cwd,
                branch_at_launch,
                repo_root,
                requested_workdir,
                repository_display_name,
                provider.as_str(),
                pull_request_number,
            ],
        )
        .map_err(Error::from)?;
        Ok(())
    }

    pub(in crate::store) async fn fail_interrupted_preparations(
        &self,
        reason: &str,
    ) -> std::result::Result<Vec<SessionId>, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        let mut stmt = conn
            .prepare(
                "UPDATE session SET status = 'failed', failure_reason = ?1 \
                 WHERE status = 'spawning' AND awaited_repository IS NOT NULL \
                 RETURNING id",
            )
            .map_err(Error::from)?;
        let rows = stmt
            .query_map(params![reason], |row| row.get::<_, String>(0))
            .map_err(Error::from)?;
        let mut ids = Vec::new();
        for row in rows {
            ids.push(SessionId::from(row.map_err(Error::from)?));
        }
        Ok(ids)
    }
}
