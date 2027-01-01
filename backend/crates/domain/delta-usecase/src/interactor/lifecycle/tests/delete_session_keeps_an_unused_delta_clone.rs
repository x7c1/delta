use crate::interactor::testing::*;
use crate::{DiskItem, SessionRemoval};

use super::removal_support::{closed_session, worktree_path, DeltaHome};

/// Removing the last session that worked from one of Delta's clones, which
/// holds no work, removes the session's worktree and branch and leaves the
/// clone: something outside Delta — here a symlink from another directory —
/// may point into it. Git is not asked about the clone, and nothing of it is
/// removed or reported.
#[tokio::test]
async fn delete_session_keeps_an_unused_delta_clone() {
    let home = DeltaHome::new();
    let clone = home.clone("x7c1", "dotfiles");
    let config = std::path::Path::new(&clone).join("home-manager");
    std::fs::create_dir_all(&config).unwrap();
    std::fs::write(config.join("home.nix"), "{ }").unwrap();
    let outside = tempfile::tempdir().unwrap();
    let link = outside.path().join("home-manager");
    std::os::unix::fs::symlink(&config, &link).unwrap();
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
            ],
            kept: vec![],
        }
    );
    let git = ix.git_worktree_fake();
    assert!(git.clone_work_calls.lock().unwrap().is_empty());
    assert_eq!(*git.forgotten.lock().unwrap(), vec![path]);
    let workspace = ix.workspace_fake();
    assert!(workspace.removed_trees.lock().unwrap().is_empty());
    assert!(workspace.removed_empty_dirs.lock().unwrap().is_empty());
    assert!(std::path::Path::new(&clone).join(".git").is_dir());
    assert!(
        link.join("home.nix").is_file(),
        "the symlink from outside still reaches into the clone"
    );
}

/// A session that worked in the clone itself, with no worktree, leaves it
/// too: its removal touches nothing on disk.
#[tokio::test]
async fn delete_session_in_a_delta_clone_touches_nothing_on_disk() {
    let home = DeltaHome::new();
    let clone = home.clone("x7c1", "delta");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home.path());
    let id = closed_session(&ix, "sess-1", &clone, Some(&clone), None).await;

    let removal = ix.delete_session(&id).await.unwrap();

    assert_eq!(removal, SessionRemoval::default());
    assert!(ix.git_worktree_fake().removal_untouched());
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
}
