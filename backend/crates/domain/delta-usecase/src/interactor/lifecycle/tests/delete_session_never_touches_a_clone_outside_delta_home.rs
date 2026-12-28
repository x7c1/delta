use crate::interactor::testing::*;
use crate::DiskItem;

use super::removal_support::{canonical, closed_session, worktree_path, DeltaHome};

/// A clone the user made — under a clone root, or anywhere else outside
/// Delta's home's `repos/<owner>/<repo>` — is never a candidate: git is not
/// asked about it and nothing of it is reported. So is a directory below one
/// of Delta's clones, which is not the clone itself.
#[tokio::test]
async fn delete_session_never_touches_a_clone_outside_delta_home() {
    let home = DeltaHome::new();
    let delta_clone = home.clone("x7c1", "delta");
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(root.path().join("delta/.git")).unwrap();
    let user_clone = canonical(&root.path().join("delta"));
    // Directly under repos/, one level too shallow to be a clone.
    std::fs::create_dir_all(home.path() + "/repos/shallow/.git").unwrap();
    let shallow = canonical(std::path::Path::new(&(home.path() + "/repos/shallow")));
    let inside = format!("{delta_clone}/sub");
    std::fs::create_dir_all(&inside).unwrap();
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home.path());
    let sessions = [
        (
            "sess-root",
            worktree_path("sess-root"),
            Some(user_clone.as_str()),
        ),
        ("sess-plain", user_clone.clone(), None),
        ("sess-shallow", shallow.clone(), Some(shallow.as_str())),
        ("sess-inside", inside.clone(), None),
    ];
    for (id, cwd, repo_root) in &sessions {
        closed_session(&ix, id, cwd, *repo_root, None).await;
    }

    for (id, _, _) in &sessions {
        let removal = ix.delete_session(&(*id).into()).await.unwrap();
        let mentions_clone = removal
            .removed
            .iter()
            .chain(removal.kept.iter().map(|kept| &kept.item))
            .any(|item| matches!(item, DiskItem::Clone(_)));
        assert!(!mentions_clone, "{id}: {removal:?}");
    }
    assert!(ix
        .git_worktree_fake()
        .clone_work_calls
        .lock()
        .unwrap()
        .is_empty());
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
}
