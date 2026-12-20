//! The boards Delta created.

use crate::error::Result;

use super::FakeStore;

impl FakeStore {
    pub(super) async fn record_created_board(&self, workdir: &str, path: &str) -> Result<()> {
        let mut g = self.inner.lock().unwrap();
        g.created_boards
            .insert((workdir.to_owned(), path.to_owned()));
        Ok(())
    }

    pub(super) async fn created_boards(&self, workdir: &str) -> Result<Vec<String>> {
        let g = self.inner.lock().unwrap();
        Ok(g.created_boards
            .iter()
            .filter(|(dir, _)| dir == workdir)
            .map(|(_, path)| path.clone())
            .collect())
    }

    pub(super) async fn forget_created_board(&self, workdir: &str, path: &str) -> Result<()> {
        let mut g = self.inner.lock().unwrap();
        g.created_boards
            .remove(&(workdir.to_owned(), path.to_owned()));
        Ok(())
    }
}
