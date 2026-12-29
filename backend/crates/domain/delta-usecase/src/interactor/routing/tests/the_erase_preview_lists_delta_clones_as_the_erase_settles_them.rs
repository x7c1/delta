use crate::interactor::testing::*;
use crate::ports::CloneWork;
use crate::{DeltaHomeClone, KeepReason};

/// Create a clone at `<home>/repos/<owner>/<repo>`, returning its resolved
/// path.
fn make_clone(home: &std::path::Path, owner: &str, repo: &str) -> String {
    let path = home.join("repos").join(owner).join(repo);
    std::fs::create_dir_all(path.join(".git")).unwrap();
    std::fs::canonicalize(&path)
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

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

    let mut preview = ix.preview_delta_home_clones().await;
    preview.sort_by(|a, b| a.path.cmp(&b.path));

    let mut expected = vec![
        DeltaHomeClone {
            path: clean,
            kept: None,
        },
        DeltaHomeClone {
            path: dirty,
            kept: Some(KeepReason::Dirty),
        },
        DeltaHomeClone {
            path: broken,
            kept: Some(KeepReason::Failed("git error: clone work failed".into())),
        },
    ];
    expected.sort_by(|a, b| a.path.cmp(&b.path));
    assert_eq!(preview, expected);
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
}

/// Without a home there is nothing to preview.
#[tokio::test]
async fn the_erase_preview_lists_no_clone_without_a_home() {
    let ix = interactor_with_git(FakeGitWorktree::default());
    assert!(ix.preview_delta_home_clones().await.is_empty());
}
