//! A workspace that touches no filesystem.

use async_trait::async_trait;

use delta_usecase::Workspace;

/// A no-op `Workspace` so a spawn does not touch the real filesystem.
pub(super) struct NoopWorkspace;

#[async_trait]
impl Workspace for NoopWorkspace {
    async fn write_session_settings(
        &self,
        _workdir: &str,
        _settings_json: &str,
    ) -> delta_usecase::Result<()> {
        Ok(())
    }

    async fn resolve_existing_dir(&self, path: &str) -> delta_usecase::Result<String> {
        // The end-to-end tests name a workdir only because a new session
        // requires one; a real resolution is unnecessary, so echo the path back
        // as already-canonical.
        Ok(path.to_owned())
    }

    async fn is_existing_dir(&self, _path: &str) -> delta_usecase::Result<bool> {
        // No filesystem behind this workspace: every launch directory counts
        // as present, like the echoed `resolve_existing_dir` above.
        Ok(true)
    }

    async fn list_dirs(
        &self,
        path: &str,
        _include_hidden: bool,
    ) -> delta_usecase::Result<delta_usecase::DirListing> {
        Ok(delta_usecase::DirListing {
            path: path.to_owned(),
            parent: None,
            entries: Vec::new(),
        })
    }

    async fn openable(&self, _path: &str) -> delta_usecase::Result<Option<String>> {
        Ok(None)
    }

    async fn modified_at(&self, path: &str) -> delta_usecase::Result<std::time::SystemTime> {
        Err(delta_usecase::Error::Workspace(format!(
            "{path}: no filesystem behind this workspace"
        )))
    }

    async fn remove_dir_tree(&self, _path: &str) -> delta_usecase::Result<()> {
        Ok(())
    }

    async fn remove_empty_dir(&self, _path: &str) -> delta_usecase::Result<bool> {
        Ok(false)
    }

    async fn dir_size(&self, path: &str) -> delta_usecase::Result<u64> {
        Err(delta_usecase::Error::Workspace(format!(
            "{path}: no filesystem behind this workspace"
        )))
    }
}
