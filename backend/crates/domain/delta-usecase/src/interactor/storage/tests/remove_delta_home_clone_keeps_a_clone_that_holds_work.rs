use crate::interactor::testing::*;
use crate::ports::CloneWork;
use crate::{DeltaCloneRemoval, KeepReason};

use super::support::{delta_clone, home_path, under_base};

/// A clone no session uses is still kept while git finds work in it — a
/// worktree made from it, uncommitted changes, commits on no remote, a stash
/// — each with its reason; a clone git cannot be asked about is kept with the
/// failure. Nothing of it is removed and its trust entry stays.
#[tokio::test]
async fn remove_delta_home_clone_keeps_a_clone_that_holds_work() {
    let cases = [
        (
            Scripted::Answer(Some(CloneWork::Worktree)),
            KeepReason::WorktreeLeft,
        ),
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
            Scripted::GitFailure,
            KeepReason::Failed("git error: clone work failed".into()),
        ),
    ];
    for (answer, reason) in cases {
        let home = tempfile::tempdir().unwrap();
        let clone = delta_clone(home.path(), "x7c1", "delta");
        let git = FakeGitWorktree::default().with_clone_work(&clone, answer);
        let ix = interactor_with_git(git).with_delta_home(home_path(&home));

        let removal = ix.remove_delta_home_clone(&clone).await.unwrap();

        assert_eq!(removal, DeltaCloneRemoval::Kept(reason), "{answer:?}");
        assert!(ix.git_worktree_fake().removal_untouched(), "{answer:?}");
        let workspace = ix.workspace_fake();
        assert!(workspace.removed_trees.lock().unwrap().is_empty());
        assert!(workspace.removed_empty_dirs.lock().unwrap().is_empty());
    }
}

/// A worktree still made from the clone keeps it even when the worktree is a
/// clean one under the worktree base, which erasing everything would remove
/// first: the Storage removal does not remove worktrees.
#[tokio::test]
async fn remove_delta_home_clone_keeps_a_clone_a_clean_worktree_is_made_from() {
    let home = tempfile::tempdir().unwrap();
    let clone = delta_clone(home.path(), "x7c1", "delta");
    let worktree = under_base("x7c1-delta-left");
    let git = FakeGitWorktree::default()
        .with_inspection(&worktree, &clone, false)
        .with_clone_worktrees(&clone, &[&worktree]);
    let ix = interactor_with_git(git).with_delta_home(home_path(&home));

    let removal = ix.remove_delta_home_clone(&clone).await.unwrap();

    assert_eq!(removal, DeltaCloneRemoval::Kept(KeepReason::WorktreeLeft));
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
}
