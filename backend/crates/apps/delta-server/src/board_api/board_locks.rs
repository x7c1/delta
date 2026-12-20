//! One lock per board file.

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};

/// A lock per board file, keyed by a [`BoardLockKey`] that every spelling of
/// one file shares, held across a change's read, apply and write so that two
/// callers changing one board at once (an agent and the user, say) lose
/// neither change.
#[derive(Debug, Default)]
pub(crate) struct BoardLocks {
    files: Mutex<HashMap<BoardLockKey, Arc<AsyncMutex<()>>>>,
}

impl BoardLocks {
    /// No file locked.
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// Waits for, then holds, the lock of `file` (the board's path joined to
    /// the canonical working directory) until the guard is dropped.
    ///
    /// The key is computed off the async runtime, since it asks the file
    /// system about `file`'s directory. The map drops the locks nobody holds
    /// or waits for as it goes, so it stays as large as the number of boards
    /// being changed at once.
    pub(crate) async fn lock(&self, file: PathBuf) -> OwnedMutexGuard<()> {
        let key = BoardLockKey::of(file).await;
        let lock = {
            let mut files = self.files.lock().unwrap_or_else(PoisonError::into_inner);
            // Held by the map alone: no change holds it and none waits for it.
            files.retain(|_, lock| Arc::strong_count(lock) > 1);
            Arc::clone(files.entry(key).or_default())
        };
        lock.lock_owned().await
    }
}

/// What a board file's lock is keyed by: the same for every spelling of one
/// file, so that on a case-insensitive file system (macOS's default APFS,
/// Windows) `Plan.board.json` and `plan.board.json`, or `Docs/plan.board.json`
/// and `docs/plan.board.json`, take one lock.
///
/// The directory is identified by the directory itself rather than its
/// spelling, and the file name is compared in Unicode lowercase. On a
/// case-sensitive file system the latter makes `A.board.json` and
/// `a.board.json` share a lock, which only serialises their changes.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
enum BoardLockKey {
    /// The file `name` (lowercased) in the directory `dir`.
    Identified { dir: DirIdentity, name: OsString },
    /// The path as the request spelled it, used when the directory could not
    /// be identified (it vanished between the request and the lock). The
    /// read or write that follows reports that error; the lock does not.
    Spelled(PathBuf),
}

/// A directory, told apart by the directory itself.
#[cfg(unix)]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct DirIdentity {
    device: u64,
    inode: u64,
}

/// A directory, told apart by its canonical path.
#[cfg(not(unix))]
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct DirIdentity(PathBuf);

impl DirIdentity {
    /// The directory at `dir`, following symbolic links.
    #[cfg(unix)]
    fn of(dir: &Path) -> std::io::Result<Self> {
        use std::os::unix::fs::MetadataExt;
        let metadata = std::fs::metadata(dir)?;
        Ok(Self {
            device: metadata.dev(),
            inode: metadata.ino(),
        })
    }

    /// The directory at `dir`, following symbolic links.
    #[cfg(not(unix))]
    fn of(dir: &Path) -> std::io::Result<Self> {
        std::fs::canonicalize(dir).map(Self)
    }
}

impl BoardLockKey {
    /// The key of `file`, computed on a blocking thread.
    async fn of(file: PathBuf) -> Self {
        let spelled = file.clone();
        match tokio::task::spawn_blocking(move || Self::of_blocking(file)).await {
            Ok(key) => key,
            Err(error) => {
                tracing::warn!(
                    path = %spelled.display(),
                    %error,
                    "board lock key task failed; keying the lock by the path as spelled"
                );
                Self::Spelled(spelled)
            }
        }
    }

    /// The key of `file`, asking the file system about its directory.
    fn of_blocking(file: PathBuf) -> Self {
        let (Some(dir), Some(name)) = (file.parent(), file.file_name()) else {
            return Self::Spelled(file);
        };
        match DirIdentity::of(dir) {
            Ok(dir) => Self::Identified {
                dir,
                name: lowercase(name),
            },
            Err(error) => {
                tracing::debug!(
                    path = %file.display(),
                    %error,
                    "board directory not identified; keying the lock by the path as spelled"
                );
                Self::Spelled(file)
            }
        }
    }
}

/// `name` in Unicode lowercase, or as it is when it is not Unicode.
fn lowercase(name: &std::ffi::OsStr) -> OsString {
    match name.to_str() {
        Some(name) => OsString::from(name.to_lowercase()),
        None => name.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    /// Holds `first`'s lock and asserts that `second`'s lock waits for it,
    /// then gets it once `first`'s is released.
    async fn assert_waits(first: PathBuf, second: PathBuf) {
        let locks = Arc::new(BoardLocks::new());
        let held = locks.lock(first).await;

        let waiting = {
            let locks = Arc::clone(&locks);
            tokio::spawn(async move { locks.lock(second).await })
        };
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(!waiting.is_finished(), "the second change must wait");

        drop(held);
        tokio::time::timeout(Duration::from_secs(5), waiting)
            .await
            .expect("the second change gets the lock once the first lets go")
            .unwrap();
    }

    #[tokio::test]
    async fn a_second_change_of_one_file_waits_for_the_first() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.board.json");
        assert_waits(file.clone(), file).await;
    }

    #[tokio::test]
    async fn names_that_differ_only_in_case_share_a_lock() {
        let dir = tempfile::tempdir().unwrap();
        assert_waits(
            dir.path().join("Plan.board.json"),
            dir.path().join("plan.board.json"),
        )
        .await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn one_directory_reached_two_ways_shares_a_lock() {
        let dir = tempfile::tempdir().unwrap();
        let docs = dir.path().join("docs");
        std::fs::create_dir(&docs).unwrap();
        let link = dir.path().join("Docs");
        std::os::unix::fs::symlink(&docs, &link).unwrap();
        assert_waits(docs.join("plan.board.json"), link.join("plan.board.json")).await;
    }

    #[tokio::test]
    async fn two_boards_in_one_directory_do_not_wait_for_each_other() {
        let dir = tempfile::tempdir().unwrap();
        let locks = BoardLocks::new();
        let _held = locks.lock(dir.path().join("a.board.json")).await;
        tokio::time::timeout(
            Duration::from_secs(5),
            locks.lock(dir.path().join("b.board.json")),
        )
        .await
        .expect("another board's lock is not held up");
    }

    #[tokio::test]
    async fn a_missing_directory_falls_back_to_the_spelled_path() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("gone").join("a.board.json");
        assert_eq!(
            BoardLockKey::of(file.clone()).await,
            BoardLockKey::Spelled(file.clone())
        );
        assert_waits(file.clone(), file).await;
    }

    #[tokio::test]
    async fn locks_nobody_holds_are_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let locks = BoardLocks::new();
        drop(locks.lock(dir.path().join("a.board.json")).await);
        drop(locks.lock(dir.path().join("b.board.json")).await);
        assert_eq!(locks.files.lock().unwrap().len(), 1);
    }
}
