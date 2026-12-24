//! Which files and directories may be opened with their default application.

use std::fs::Metadata;
use std::io::ErrorKind;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;

use super::FsWorkspace;
use crate::error::Result;

/// Extensions the default application runs instead of showing, whether or not
/// the file has the executable permission: launchers, macOS bundles and
/// scripts, and programs a registered runtime (Java, Wine) starts.
const RUN_BY_EXTENSION: &[&str] = &[
    "action", "app", "bat", "cmd", "command", "desktop", "exe", "jar", "msi", "pkg", "scpt",
    "terminal", "tool", "workflow",
];

impl FsWorkspace {
    /// The canonical form of `path` when it is a directory or a regular file
    /// that opening does not run; `None` for anything else, a path that is
    /// missing or out of reach included.
    pub(super) async fn find_openable(&self, path: &str) -> Result<Option<String>> {
        // Judged by where it leads, so that a link cannot dress up a program.
        let found = match tokio::fs::canonicalize(path).await {
            Ok(found) => found,
            Err(err) if names_nothing(&err) => return Ok(None),
            Err(err) => return Err(err.into()),
        };
        let metadata = match tokio::fs::metadata(&found).await {
            Ok(metadata) => metadata,
            Err(err) if names_nothing(&err) => return Ok(None),
            Err(err) => return Err(err.into()),
        };
        // A path that is not UTF-8 cannot be passed on as it is.
        Ok(found
            .to_str()
            .filter(|_| only_shown(&found, &metadata))
            .map(str::to_owned))
    }
}

/// Whether `err` says that a reply's text names no file: any text may be asked
/// about, so one no file could have is as good as missing.
fn names_nothing(err: &std::io::Error) -> bool {
    matches!(
        err.kind(),
        ErrorKind::NotFound
            | ErrorKind::NotADirectory
            | ErrorKind::PermissionDenied
            | ErrorKind::InvalidInput
            | ErrorKind::InvalidFilename
    ) || err.raw_os_error() == Some(libc::ELOOP)
}

fn only_shown(path: &Path, metadata: &Metadata) -> bool {
    let run_by_extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            RUN_BY_EXTENSION.contains(&extension.to_ascii_lowercase().as_str())
        });
    let executable_file = metadata.is_file() && metadata.permissions().mode() & 0o111 != 0;
    (metadata.is_dir() || metadata.is_file()) && !run_by_extension && !executable_file
}

#[cfg(test)]
mod tests {
    use std::fs::{self, Permissions};

    use super::*;

    async fn openable(path: &Path) -> Option<String> {
        FsWorkspace::new()
            .find_openable(path.to_str().unwrap())
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn files_and_directories_are_openable_by_their_canonical_path() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        fs::write(root.join("a.png"), "").unwrap();
        fs::create_dir(root.join("sub")).unwrap();

        assert_eq!(
            openable(&root.join("sub/../a.png")).await.as_deref(),
            root.join("a.png").to_str(),
        );
        assert_eq!(openable(&root).await.as_deref(), root.to_str());
    }

    #[tokio::test]
    async fn what_opening_would_run_is_not_openable() {
        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("run.sh");
        fs::write(&script, "").unwrap();
        fs::set_permissions(&script, Permissions::from_mode(0o755)).unwrap();
        let launcher = dir.path().join("a.Desktop");
        fs::write(&launcher, "").unwrap();
        let bundle = dir.path().join("a.app");
        fs::create_dir(&bundle).unwrap();
        let link = dir.path().join("notes.txt");
        std::os::unix::fs::symlink(&script, &link).unwrap();

        for path in [&script, &launcher, &bundle, &link] {
            assert_eq!(openable(path).await, None, "{path:?}");
        }
    }

    #[tokio::test]
    async fn text_that_names_no_file_is_not_openable() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        fs::write(&file, "").unwrap();
        let looping = dir.path().join("loop");
        std::os::unix::fs::symlink(&looping, &looping).unwrap();

        for path in [
            dir.path().join("missing"),
            file.join("below-a-file"),
            dir.path().join("x".repeat(5_000)),
            dir.path().join("nul\0byte"),
            looping,
            "/dev/null".into(),
        ] {
            assert_eq!(openable(&path).await, None);
        }
    }
}
