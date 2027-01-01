use delta_time::Instant;

use crate::interactor::testing::*;
use crate::{DiskItem, PruneCriteria, PruneStatus};

use super::removal_support::{closed_session, worktree_path, DeltaHome};

/// "Remove old sessions" leaves Delta's clones on disk: two sessions of one
/// batch that worked from the same clone, each in its own worktree, are both
/// removed with their worktrees, and the clone — used by no session any more,
/// holding no work — stays, neither removed nor reported as kept.
#[tokio::test]
async fn prune_sessions_keeps_delta_clones() {
    let home = DeltaHome::new();
    let clone = home.clone("x7c1", "delta");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home.path());
    for id in ["sess-a", "sess-b"] {
        closed_session(
            &ix,
            id,
            &worktree_path(id),
            Some(&clone),
            Some(&format!("delta-{id}")),
        )
        .await;
    }
    let criteria = PruneCriteria {
        older_than_days: 0,
        statuses: PruneStatus::ALL.to_vec(),
    };
    let now = Instant::from_epoch_secs(4_102_444_800).expect("in range"); // 2100-01-01

    let report = ix.prune_sessions(&criteria, now).await.unwrap();

    assert_eq!(report.removed.len(), 2);
    assert!(report.kept.is_empty(), "{:?}", report.kept);
    assert!(!report
        .kept
        .iter()
        .any(|kept| matches!(kept.kept.item, DiskItem::Clone(_))));
    assert!(ix
        .git_worktree_fake()
        .clone_work_calls
        .lock()
        .unwrap()
        .is_empty());
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
    assert!(std::path::Path::new(&clone).join(".git").is_dir());
}
