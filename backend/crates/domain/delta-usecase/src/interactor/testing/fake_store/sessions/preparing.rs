//! Session rows started from a repository with no clone yet: the preparing
//! row, its launch, and the boot-time sweep, mirroring the real store.

use delta_model::{Session, SessionId, SessionStatus, ThreadId};

use crate::error::Result;
use crate::ports::{PreparingSession, SpawningSession};

use super::super::FakeStore;

impl FakeStore {
    pub(in crate::interactor::testing::fake_store) async fn insert_preparing_session(
        &self,
        preparing: PreparingSession<'_>,
    ) -> Result<(Session, ThreadId)> {
        let PreparingSession {
            id,
            clone_path,
            repository,
            provider,
            pull_request_number,
        } = preparing;
        let (mut session, main_id) = self
            .insert_spawning_session(SpawningSession {
                id,
                cwd: clone_path,
                branch_at_launch: None,
                repo_root: None,
                requested_workdir: Some(clone_path),
                repository_display_name: Some(&repository.slug()),
                provider,
                pull_request_number,
            })
            .await?;
        // Mirror the real store, which reads a spawning row that still awaits
        // a repository as preparing.
        session.status = SessionStatus::Preparing;
        self.set_session_status(id, SessionStatus::Preparing);
        Ok((session, main_id))
    }

    pub(in crate::interactor::testing::fake_store) async fn launch_prepared_session(
        &self,
        spawning: SpawningSession<'_>,
    ) -> Result<()> {
        let mut g = self.inner.lock().unwrap();
        if let Some(session) = g
            .sessions
            .iter_mut()
            .find(|s| &s.id == spawning.id && s.status == SessionStatus::Preparing)
        {
            session.status = SessionStatus::Spawning;
            session.cwd = spawning.cwd.to_owned();
            session.branch_at_launch = spawning.branch_at_launch.map(str::to_owned);
            session.repo_root = spawning.repo_root.map(str::to_owned);
            session.requested_workdir = spawning.requested_workdir.map(str::to_owned);
            session.repository_display_name = spawning.repository_display_name.map(str::to_owned);
            session.provider = spawning.provider;
            session.pull_request_number = spawning.pull_request_number;
        }
        Ok(())
    }

    pub(in crate::interactor::testing::fake_store) async fn fail_interrupted_preparations(
        &self,
        reason: &str,
    ) -> Result<Vec<SessionId>> {
        let mut g = self.inner.lock().unwrap();
        let mut failed = Vec::new();
        for session in g
            .sessions
            .iter_mut()
            .filter(|s| s.status == SessionStatus::Preparing)
        {
            session.status = SessionStatus::Failed;
            session.failure_reason = Some(reason.to_owned());
            failed.push(session.id.clone());
        }
        Ok(failed)
    }
}
