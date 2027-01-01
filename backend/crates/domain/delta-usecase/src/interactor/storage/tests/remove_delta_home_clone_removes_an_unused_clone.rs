use crate::interactor::testing::*;
use crate::DeltaCloneRemoval;

use super::support::{delta_clone, home_path};

/// A listed clone no session uses and that holds no work is removed: the
/// clone directory, then its trust entry, then the owner directory it leaves
/// empty. Delta's home and its `repos/` are left alone.
#[tokio::test]
async fn remove_delta_home_clone_removes_an_unused_clone() {
    let home = tempfile::tempdir().unwrap();
    let clone = delta_clone(home.path(), "x7c1", "delta");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home_path(&home));

    let removal = ix.remove_delta_home_clone(&clone).await.unwrap();

    assert_eq!(
        removal,
        DeltaCloneRemoval::Removed {
            trust_entry_kept: None
        }
    );
    let git = ix.git_worktree_fake();
    assert_eq!(*git.clone_work_calls.lock().unwrap(), vec![clone.clone()]);
    assert_eq!(*git.forgotten.lock().unwrap(), vec![clone.clone()]);
    let workspace = ix.workspace_fake();
    assert_eq!(
        *workspace.removed_trees.lock().unwrap(),
        vec![clone.clone()]
    );
    let owner_dir = std::path::Path::new(&clone)
        .parent()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    assert_eq!(
        *workspace.removed_empty_dirs.lock().unwrap(),
        vec![owner_dir]
    );
}

/// Forgetting the removed clone's trust entry can fail: the clone stays
/// removed, and the answer says the trust entry was kept and why.
#[tokio::test]
async fn remove_delta_home_clone_reports_a_trust_entry_it_could_not_forget() {
    let home = tempfile::tempdir().unwrap();
    let clone = delta_clone(home.path(), "x7c1", "delta");
    let git = FakeGitWorktree::default().with_forget_failure(&clone);
    let ix = interactor_with_git(git).with_delta_home(home_path(&home));

    let removal = ix.remove_delta_home_clone(&clone).await.unwrap();

    assert_eq!(
        removal,
        DeltaCloneRemoval::Removed {
            trust_entry_kept: Some("git error: forget trust failed".into())
        }
    );
    assert_eq!(
        *ix.workspace_fake().removed_trees.lock().unwrap(),
        vec![clone]
    );
}
