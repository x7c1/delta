use delta_time::Instant;

use crate::interactor::testing::*;
use crate::{DiskItem, PruneCriteria, PruneStatus};

use super::removal_support::{closed_session, worktree_path, DeltaHome};

/// Two sessions of one batch that worked from the same clone of Delta's, each
/// in its own worktree: the first one's removal keeps the clone for the
/// second, the second's removes it, and the report lists only the removal —
/// the clone is not left behind and not reported as kept.
#[tokio::test]
async fn prune_sessions_removes_a_delta_clone_two_sessions_shared() {
    for order in [["sess-a", "sess-b"], ["sess-b", "sess-a"]] {
        let home = DeltaHome::new();
        let clone = home.clone("x7c1", "delta");
        let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home.path());
        for id in order {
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
        assert_eq!(report.removed_clones, vec![clone.clone()]);
        assert_eq!(
            *ix.workspace_fake().removed_trees.lock().unwrap(),
            vec![clone.clone()],
            "the clone is removed once"
        );
        assert!(!report
            .kept
            .iter()
            .any(|kept| kept.kept.item == DiskItem::Clone(clone.clone())));
    }
}
