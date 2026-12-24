//! `open_path`: open a file or directory a reply names with the operating
//! system's default application.
//!
//! Unlike [`open_cwd`](super::open_cwd), the path comes out of an agent's
//! prose, so no allowlist can cover it. What keeps a click from running
//! something is the kind of file: [`Workspace::openable`] refuses whatever the
//! default application would execute rather than show.

mod spellings;

use crate::error::{Error, Result};
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};

use spellings::spellings;

/// The operating system's command that opens a path with its default
/// application. Neither needs an end-of-options marker, which `xdg-open` does
/// not know: the path passed is always absolute, so never read as an option.
#[cfg(target_os = "macos")]
const DEFAULT_APP_COMMAND: &str = "open";
#[cfg(not(target_os = "macos"))]
const DEFAULT_APP_COMMAND: &str = "xdg-open";

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// What `path`, as a reply writes it, names on disk, when it may be opened:
    /// its canonical path, or `None` when nothing is there or it is something
    /// that opening could run.
    ///
    /// `~/` is the user's home, and a relative path is taken from `base`, the
    /// directory the reply was written in. A line number after the path
    /// (`src/main.rs:12`) is dropped unless a file has that very name.
    pub async fn openable_path(&self, path: &str, base: Option<&str>) -> Result<Option<String>> {
        let home = std::env::var("HOME").ok();
        for spelling in spellings(path, base, home.as_deref()) {
            if let Some(found) = self.workspace.openable(&spelling).await? {
                return Ok(Some(found));
            }
        }
        Ok(None)
    }

    /// Open `path` with the default application. It is looked up again as
    /// [`Self::openable_path`] does, and refused with
    /// [`Error::PathNotOpenable`] when it is not openable (any more).
    pub async fn open_path(&self, path: &str, base: Option<&str>) -> Result<()> {
        let Some(found) = self.openable_path(path, base).await? else {
            return Err(Error::PathNotOpenable(path.to_owned()));
        };
        self.external_opener
            .open_watched(DEFAULT_APP_COMMAND, vec![found])
            .await
    }
}

#[cfg(test)]
mod tests;
