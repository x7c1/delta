use crate::interactor::testing::*;
use crate::ports::CloneWork;
use crate::KeepReason;

use super::support::{erase_preview, make_clone};

/// The preview before erasing everything lists every clone under Delta's
/// home, as the erase finds them: the ones that hold no work as removed, the
/// ones git finds work in (or cannot check) as kept with the reason. It
/// removes nothing.
#[tokio::test]
async fn the_erase_preview_lists_delta_clones_as_the_erase_settles_them() {
    let home = tempfile::tempdir().unwrap();
    let clean = make_clone(home.path(), "solo", "tool");
    let dirty = make_clone(home.path(), "x7c1", "delta");
    let broken = make_clone(home.path(), "x7c1", "other");
    let git = FakeGitWorktree::default()
        .with_clone_work(&dirty, Scripted::Answer(Some(CloneWork::Uncommitted)))
        .with_clone_work(&broken, Scripted::GitFailure);
    let ix = interactor_with_git(git).with_delta_home(home.path().to_string_lossy().into_owned());

    let preview = erase_preview(&ix).await;

    let mut expected = vec![
        (clean, None),
        (dirty, Some(KeepReason::Dirty)),
        (
            broken,
            Some(KeepReason::Failed("git error: clone work failed".into())),
        ),
    ];
    expected.sort_by(|a, b| a.0.cmp(&b.0));
    assert_eq!(preview, expected);
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
}

/// Without a home there is nothing to preview.
#[tokio::test]
async fn the_erase_preview_lists_no_clone_without_a_home() {
    let ix = interactor_with_git(FakeGitWorktree::default());
    assert!(ix.list_delta_home_clones().await.is_empty());
}
