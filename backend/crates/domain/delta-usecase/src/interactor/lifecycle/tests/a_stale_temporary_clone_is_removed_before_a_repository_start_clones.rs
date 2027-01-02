//! What a server killed mid-clone leaves behind in Delta's home — a temporary
//! directory with a partial clone in it, and no job registry to remember it —
//! is removed before the next clone of that repository starts, so nothing of
//! it reaches the finished clone. A server of an earlier version named that
//! directory with `LEGACY_TEMP_PREFIX`; that one is cleared the same way.

use super::repository_start_support::*;
use crate::interactor::testing::*;

#[tokio::test]
async fn a_stale_temporary_clone_is_removed_before_a_repository_start_clones() {
    for leftover in [".delta-clone+delta", ".delta-clone-tmp-delta"] {
        let start = RepositoryStart::new(FakeGhCli::blocking_clone());
        let stale = start.home.path().join("repos/x7c1").join(leftover);
        std::fs::create_dir_all(&stale).unwrap();
        std::fs::write(stale.join("half-written"), b"from a dead job\n").unwrap();

        start.start("hello").await;
        wait_until(|| start.gh.clone_calls().len() == 1).await;
        start.gh.release_clone();

        let clone = std::path::PathBuf::from(start.clone_path());
        wait_until(|| clone.join(CLONE_MARKER).exists()).await;
        assert!(
            !clone.join("half-written").exists(),
            "{leftover}: nothing from the dead job survives into the clone"
        );
        assert!(!stale.exists(), "{leftover}: the leftover is removed");
        assert!(
            !start.temp_path().exists(),
            "{leftover}: the temporary directory was moved into place"
        );
    }
}
