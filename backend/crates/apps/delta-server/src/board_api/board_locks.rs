//! One lock per board file.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};

use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};

/// A lock per board file, keyed by the file's path below the canonical
/// working directory, held across a change's read, apply and write so that
/// two callers changing one board at once (an agent and the user, say) lose
/// neither change.
#[derive(Debug, Default)]
pub(crate) struct BoardLocks {
    files: Mutex<HashMap<PathBuf, Arc<AsyncMutex<()>>>>,
}

impl BoardLocks {
    /// No file locked.
    pub(crate) fn new() -> Self {
        Self::default()
    }

    /// Waits for, then holds, the lock of `file` until the guard is dropped.
    ///
    /// The map drops the locks nobody holds or waits for as it goes, so it
    /// stays as large as the number of boards being changed at once.
    pub(crate) async fn lock(&self, file: PathBuf) -> OwnedMutexGuard<()> {
        let lock = {
            let mut files = self.files.lock().unwrap_or_else(PoisonError::into_inner);
            // Held by the map alone: no change holds it and none waits for it.
            files.retain(|_, lock| Arc::strong_count(lock) > 1);
            Arc::clone(files.entry(file).or_default())
        };
        lock.lock_owned().await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn a_second_change_of_one_file_waits_for_the_first() {
        let locks = Arc::new(BoardLocks::new());
        let held = locks.lock(PathBuf::from("/w/a.board.json")).await;

        let waiting = {
            let locks = Arc::clone(&locks);
            tokio::spawn(async move { locks.lock(PathBuf::from("/w/a.board.json")).await })
        };
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(!waiting.is_finished(), "the second change must wait");

        // Another file is not held up.
        drop(locks.lock(PathBuf::from("/w/b.board.json")).await);

        drop(held);
        tokio::time::timeout(Duration::from_secs(5), waiting)
            .await
            .expect("the second change gets the lock once the first lets go")
            .unwrap();
    }

    #[tokio::test]
    async fn locks_nobody_holds_are_dropped() {
        let locks = BoardLocks::new();
        drop(locks.lock(PathBuf::from("/w/a.board.json")).await);
        drop(locks.lock(PathBuf::from("/w/b.board.json")).await);
        assert_eq!(locks.files.lock().unwrap().len(), 1);
    }
}
