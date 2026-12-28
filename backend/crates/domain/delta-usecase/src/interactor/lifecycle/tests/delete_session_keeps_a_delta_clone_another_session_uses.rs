use crate::interactor::testing::*;
use crate::{DiskItem, KeepReason, KeptItem};

use super::removal_support::{closed_session, worktree_path, DeltaHome};

/// A clone another listed session still uses is kept — whether that session
/// has it as its repository or works in the clone itself, and although it is
/// closed, since a closed session can be resumed. Git is not asked about it.
#[tokio::test]
async fn delete_session_keeps_a_delta_clone_another_session_uses() {
    for other_uses_it_as_cwd in [false, true] {
        let home = DeltaHome::new();
        let clone = home.clone("x7c1", "delta");
        let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home.path());
        let path = worktree_path("sess-1");
        let id = closed_session(&ix, "sess-1", &path, Some(&clone), Some("delta-sess-1")).await;
        if other_uses_it_as_cwd {
            closed_session(&ix, "sess-2", &clone, None, None).await;
        } else {
            closed_session(&ix, "sess-2", &worktree_path("sess-2"), Some(&clone), None).await;
        }

        let removal = ix.delete_session(&id).await.unwrap();

        assert_eq!(
            removal.kept,
            vec![KeptItem {
                item: DiskItem::Clone(clone.clone()),
                reason: KeepReason::InUseByAnotherSession,
            }],
            "other session uses it as its cwd: {other_uses_it_as_cwd}"
        );
        assert!(!removal.removed.contains(&DiskItem::Clone(clone.clone())));
        assert!(ix
            .git_worktree_fake()
            .clone_work_calls
            .lock()
            .unwrap()
            .is_empty());
        assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
    }
}
