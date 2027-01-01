//! Persisting the Claude Code session settings file and browsing the local
//! filesystem for a session's working directory.

use std::time::SystemTime;

use async_trait::async_trait;

use crate::error::Result;
use crate::ports::dir_listing::DirListing;

/// Persists the settings file that Delta hands to `claude --settings <file>`
/// and exposes the read-only filesystem queries a directory picker needs.
///
/// The session needs a settings file that points Claude Code's HTTP hooks back
/// at this server (and pins the session theme). The server renders that JSON (so
/// the hook URLs always match the running port) and this port writes it to a
/// Delta-owned path, creating parent directories as needed. The path is
/// deliberately *outside* the session's working directory, so spawning or
/// resuming in a real project never clobbers that project's own
/// `.claude/settings.json`.
///
/// A fresh session may also start in a user-selected directory, so this port
/// resolves and browses local directories: [`Self::resolve_existing_dir`]
/// validates a chosen path before launch and [`Self::list_dirs`] backs the
/// picker's browse view.
#[async_trait]
pub trait Workspace: Send + Sync {
    /// Write `settings_json` to `settings_path`, creating parent directories if
    /// absent and overwriting any existing file so the hook URLs always reflect
    /// the current port.
    ///
    /// Also called for each file that goes next to the settings file (see
    /// [`crate::SessionSettingsFile`]): every file it writes is owner-only,
    /// since each may carry the hook secret.
    async fn write_session_settings(&self, settings_path: &str, settings_json: &str) -> Result<()>;

    /// Canonicalize `path` and confirm it is an existing directory, returning
    /// the canonical absolute path.
    ///
    /// Used to validate a user-selected session working directory before launch.
    /// A missing path, a non-directory, or a path that cannot be resolved is an
    /// [`crate::Error::InvalidWorkdir`]. This never creates anything: a missing
    /// directory is rejected, not minted.
    async fn resolve_existing_dir(&self, path: &str) -> Result<String>;

    /// Whether `path` exists and is a directory (symbolic links followed).
    ///
    /// A missing path, or one that is not a directory, is `Ok(false)`; only a
    /// failure to tell (a permission error on the way, say) is an error.
    /// Checked right before a session's pane is created, so an agent is never
    /// started in a directory that is not there: tmux would silently start
    /// the pane in the home directory instead.
    async fn is_existing_dir(&self, path: &str) -> Result<bool>;

    /// List the immediate subdirectories of `path` for the picker's browse view.
    ///
    /// Returns the canonical `path`, its `parent` (or `None` at a filesystem
    /// root), and the immediate subdirectories sorted by name (case-insensitive),
    /// excluding files. Dot-directories are excluded too unless `include_hidden`
    /// is set. A missing path, a non-directory, or a permission error is an
    /// [`crate::Error::InvalidWorkdir`] / [`crate::Error::WorkdirPermission`]
    /// rather than an opaque I/O failure.
    async fn list_dirs(&self, path: &str, include_hidden: bool) -> Result<DirListing>;

    /// The canonical form of the absolute `path` when it may be opened with its
    /// default application: a directory, or a regular file, that opening shows
    /// rather than runs (symbolic links followed).
    ///
    /// `None` for a program, a script with the executable permission, a
    /// launcher or an application bundle, and where nothing is or can be
    /// reached.
    async fn openable(&self, path: &str) -> Result<Option<String>>;

    /// When the directory `path` was last modified, as its metadata reports
    /// it (symbolic links followed).
    ///
    /// A directory's modification time changes when an entry directly in it
    /// is added, removed or renamed, not when a file deeper down is edited:
    /// it dates the directory roughly, which is what Settings → Storage shows
    /// a worktree's age by. Fails when the metadata cannot be read (a missing
    /// path included) or the platform does not record the time.
    async fn modified_at(&self, path: &str) -> Result<SystemTime>;

    /// Delete the directory `path` and everything under it.
    ///
    /// Only for a leftover worktree directory git no longer knows, which the
    /// user explicitly asked to remove with its contents, and for one of
    /// Delta's clones git has just shown to hold no work: nothing here checks
    /// for work. Symlinks inside the tree are removed, never followed. A path
    /// that does not exist is not an error (there is nothing left to remove).
    async fn remove_dir_tree(&self, path: &str) -> Result<()>;

    /// Delete the directory `path` only if it is empty, returning whether it
    /// was deleted.
    ///
    /// A directory that still holds anything is left as it is (`false`), and
    /// so is a path that does not exist. Used to tidy away the worktree base
    /// and Delta's clone directories once a removal has emptied them, never to
    /// delete content.
    async fn remove_empty_dir(&self, path: &str) -> Result<bool>;

    /// The size on disk of the directory `path`: the bytes of every regular
    /// file under it. Symlinks are not followed, so a link pointing out of
    /// the tree adds nothing. Walks the whole tree, so it
    /// takes time on a large one. Fails when `path` is missing or cannot be
    /// read; an entry below it that cannot be read is skipped.
    async fn dir_size(&self, path: &str) -> Result<u64>;
}

#[async_trait]
impl Workspace for Box<dyn Workspace> {
    async fn write_session_settings(&self, settings_path: &str, settings_json: &str) -> Result<()> {
        (**self)
            .write_session_settings(settings_path, settings_json)
            .await
    }

    async fn resolve_existing_dir(&self, path: &str) -> Result<String> {
        (**self).resolve_existing_dir(path).await
    }

    async fn is_existing_dir(&self, path: &str) -> Result<bool> {
        (**self).is_existing_dir(path).await
    }

    async fn list_dirs(&self, path: &str, include_hidden: bool) -> Result<DirListing> {
        (**self).list_dirs(path, include_hidden).await
    }

    async fn openable(&self, path: &str) -> Result<Option<String>> {
        (**self).openable(path).await
    }

    async fn modified_at(&self, path: &str) -> Result<SystemTime> {
        (**self).modified_at(path).await
    }

    async fn remove_dir_tree(&self, path: &str) -> Result<()> {
        (**self).remove_dir_tree(path).await
    }

    async fn remove_empty_dir(&self, path: &str) -> Result<bool> {
        (**self).remove_empty_dir(path).await
    }
    async fn dir_size(&self, path: &str) -> Result<u64> {
        (**self).dir_size(path).await
    }
}
