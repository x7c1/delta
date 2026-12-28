use crate::interactor::testing::*;
use crate::ports::CloneWork;
use crate::{DiskItem, KeepReason, KeptItem};

use super::removal_support::{closed_session, worktree_path, DeltaHome};

/// A clone no session uses any more is still kept while git finds work in it,
/// each kind of work with its reason; a git failure keeps it too, as failed.
/// Nothing of the clone is removed then.
#[tokio::test]
async fn delete_session_keeps_a_delta_clone_that_holds_work() {
    let cases = [
        (
            Scripted::Answer(Some(CloneWork::Uncommitted)),
            KeepReason::Dirty,
        ),
        (
            Scripted::Answer(Some(CloneWork::UnpushedCommits)),
            KeepReason::UnpushedCommits,
        ),
        (Scripted::Answer(Some(CloneWork::Stash)), KeepReason::Stash),
        (
            Scripted::Answer(Some(CloneWork::Worktree)),
            KeepReason::WorktreeLeft,
        ),
        (
            Scripted::GitFailure,
            KeepReason::Failed("git error: clone work failed".into()),
        ),
    ];
    for (answer, reason) in cases {
        let home = DeltaHome::new();
        let clone = home.clone("x7c1", "delta");
        let git = FakeGitWorktree::default().with_clone_work(&clone, answer);
        let ix = interactor_with_git(git).with_delta_home(home.path());
        let path = worktree_path("sess-1");
        let id = closed_session(&ix, "sess-1", &path, Some(&clone), Some("delta-sess-1")).await;

        let removal = ix.delete_session(&id).await.unwrap();

        assert_eq!(
            removal.kept,
            vec![KeptItem {
                item: DiskItem::Clone(clone.clone()),
                reason: reason.clone(),
            }],
            "{answer:?}"
        );
        assert!(
            !removal
                .removed
                .iter()
                .any(|item| *item == DiskItem::Clone(clone.clone())
                    || *item == DiskItem::TrustEntry(clone.clone())),
            "{answer:?}: {removal:?}"
        );
        let workspace = ix.workspace_fake();
        assert!(workspace.removed_trees.lock().unwrap().is_empty());
        assert!(workspace.removed_empty_dirs.lock().unwrap().is_empty());
    }
}
