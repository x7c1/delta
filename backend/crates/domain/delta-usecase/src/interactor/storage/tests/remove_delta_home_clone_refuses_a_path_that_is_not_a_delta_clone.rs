use crate::error::Error;
use crate::interactor::testing::*;

use super::support::{delta_clone, home_path, resolved};

/// Only a path the Storage list holds, byte for byte, is removed. A clone of
/// the user's, a path outside `repos/`, a symlink under `repos/` out to the
/// user's clone, a path with `..` that resolves to a listed clone, a
/// directory one level too shallow, and a path that does not exist are each
/// refused with nothing touched: git is not asked and nothing is removed.
#[tokio::test]
async fn remove_delta_home_clone_refuses_a_path_that_is_not_a_delta_clone() {
    let home = tempfile::tempdir().unwrap();
    let listed = delta_clone(home.path(), "x7c1", "delta");
    let user_root = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(user_root.path().join("mine/.git")).unwrap();
    let user_clone = resolved(&user_root.path().join("mine"));
    let link = home.path().join("repos/x7c1/linked");
    std::os::unix::fs::symlink(user_root.path().join("mine"), &link).unwrap();
    std::fs::create_dir_all(home.path().join("repos/shallow/.git")).unwrap();
    let repos = resolved(&home.path().join("repos"));
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home_path(&home));

    let refused = [
        user_clone,
        link.to_string_lossy().into_owned(),
        format!("{repos}/x7c1/linked"),
        format!("{repos}/x7c1/../x7c1/delta"),
        format!("{repos}/shallow"),
        format!("{repos}/x7c1/gone"),
        "/etc".to_owned(),
        String::new(),
    ];
    for path in &refused {
        let err = ix.remove_delta_home_clone(path).await.unwrap_err();
        assert!(
            matches!(&err, Error::NotADeltaClone(named) if named == path),
            "{path:?}: {err:?}"
        );
    }

    let git = ix.git_worktree_fake();
    assert!(git.clone_work_calls.lock().unwrap().is_empty());
    assert!(git.removal_untouched());
    let workspace = ix.workspace_fake();
    assert!(workspace.removed_trees.lock().unwrap().is_empty());
    assert!(workspace.removed_empty_dirs.lock().unwrap().is_empty());
    assert!(user_root.path().join("mine/.git").is_dir());
    assert!(std::path::Path::new(&listed).join(".git").is_dir());
}

/// Without a home no path is one of Delta's clones.
#[tokio::test]
async fn remove_delta_home_clone_refuses_everything_without_a_home() {
    let ix = interactor_with_git(FakeGitWorktree::default());
    assert!(matches!(
        ix.remove_delta_home_clone("/h/repos/x7c1/delta").await,
        Err(Error::NotADeltaClone(_))
    ));
}
