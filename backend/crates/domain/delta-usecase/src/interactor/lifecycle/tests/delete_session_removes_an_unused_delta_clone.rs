use crate::interactor::testing::*;
use crate::{DiskItem, KeepReason, KeptItem, SessionRemoval};

use super::removal_support::{closed_session, parent_of, worktree_path, DeltaHome};

/// Removing the last session that worked from one of Delta's clones removes
/// the clone after the session's worktree and branch: the clone directory,
/// then its trust entry, then the owner directory it leaves empty. Delta's
/// home and its `repos/` are not this removal's to remove.
#[tokio::test]
async fn delete_session_removes_an_unused_delta_clone() {
    let home = DeltaHome::new();
    let clone = home.clone("x7c1", "delta");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home.path());
    let path = worktree_path("sess-1");
    let id = closed_session(&ix, "sess-1", &path, Some(&clone), Some("delta-sess-1")).await;

    let removal = ix.delete_session(&id).await.unwrap();

    assert_eq!(
        removal,
        SessionRemoval {
            removed: vec![
                DiskItem::Worktree(path.clone()),
                DiskItem::TrustEntry(path.clone()),
                DiskItem::Branch("delta-sess-1".into()),
                DiskItem::Clone(clone.clone()),
                DiskItem::TrustEntry(clone.clone()),
            ],
            kept: vec![],
        }
    );
    let git = ix.git_worktree_fake();
    assert_eq!(*git.clone_work_calls.lock().unwrap(), vec![clone.clone()]);
    assert_eq!(*git.forgotten.lock().unwrap(), vec![path, clone.clone()]);
    let workspace = ix.workspace_fake();
    assert_eq!(
        *workspace.removed_trees.lock().unwrap(),
        vec![clone.clone()]
    );
    assert_eq!(
        *workspace.removed_empty_dirs.lock().unwrap(),
        vec![parent_of(&clone)],
        "the owner directory goes; the home and repos/ are left alone"
    );
}

/// A home reached through a symlink still counts: a session that recorded
/// its clone by the symlinked path has it removed, reported by the resolved
/// path.
#[tokio::test]
async fn delete_session_finds_a_delta_clone_through_a_symlinked_home() {
    let home = DeltaHome::new();
    let clone = home.clone("x7c1", "delta");
    let links = tempfile::tempdir().unwrap();
    let linked_home = links.path().join("home");
    std::os::unix::fs::symlink(home.path(), &linked_home).unwrap();
    let linked_home = linked_home.to_string_lossy().into_owned();
    let linked_clone = format!("{linked_home}/repos/x7c1/delta");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(&linked_home);
    let id = closed_session(&ix, "sess-1", &linked_clone, Some(&linked_clone), None).await;

    let removal = ix.delete_session(&id).await.unwrap();

    assert_eq!(
        removal.removed,
        vec![DiskItem::Clone(clone.clone()), DiskItem::TrustEntry(clone)]
    );
    assert!(removal.kept.is_empty());
}

/// Forgetting the removed clone's trust entry can fail: the clone stays
/// removed, the trust entry is reported as kept with the failure, and the
/// owner directory it emptied still goes.
#[tokio::test]
async fn delete_session_keeps_a_removed_clones_trust_entry_it_could_not_forget() {
    let home = DeltaHome::new();
    let clone = home.clone("x7c1", "delta");
    let git = FakeGitWorktree::default().with_forget_failure(&clone);
    let ix = interactor_with_git(git).with_delta_home(home.path());
    let id = closed_session(&ix, "sess-1", &clone, Some(&clone), None).await;

    let removal = ix.delete_session(&id).await.unwrap();

    assert_eq!(
        removal,
        SessionRemoval {
            removed: vec![DiskItem::Clone(clone.clone())],
            kept: vec![KeptItem {
                item: DiskItem::TrustEntry(clone.clone()),
                reason: KeepReason::Failed("git error: forget trust failed".into()),
            }],
        }
    );
    let workspace = ix.workspace_fake();
    assert_eq!(
        *workspace.removed_trees.lock().unwrap(),
        vec![clone.clone()]
    );
    assert_eq!(
        *workspace.removed_empty_dirs.lock().unwrap(),
        vec![parent_of(&clone)]
    );
}
