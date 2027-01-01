use crate::interactor::testing::*;
use crate::ports::CloneWork;
use crate::{
    DeltaCloneSize, DeltaHomeClone, DeltaHomeCloneSession, DeltaHomeCloneSessionState, KeepReason,
};

use super::support::{delta_clone, home_path, session_from, under_base};

/// The Storage list holds every clone under Delta's home, sorted by path,
/// each with its repository, why removing it now would keep it (a session
/// uses it, it holds work, or git cannot be asked), and whether it holds
/// files git ignores. A clone of the user's — outside the home, or reached
/// through a symlink out of `repos/` — is not listed, and git is not asked
/// about it. Nothing is removed.
#[tokio::test]
async fn list_delta_home_clones_tells_which_can_be_removed() {
    let home = tempfile::tempdir().unwrap();
    let free = delta_clone(home.path(), "solo", "tool");
    let used = delta_clone(home.path(), "x7c1", "delta");
    let dirty = delta_clone(home.path(), "x7c1", "frieze");
    let broken = delta_clone(home.path(), "x7c1", "howan");
    let user_root = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(user_root.path().join("mine/.git")).unwrap();
    std::os::unix::fs::symlink(
        user_root.path().join("mine"),
        home.path().join("repos/x7c1/linked"),
    )
    .unwrap();
    let git = FakeGitWorktree::default()
        .with_clone_work(&dirty, Scripted::Answer(Some(CloneWork::Uncommitted)))
        .with_clone_work(&broken, Scripted::GitFailure)
        .with_ignored_files(&free, Scripted::Answer(true));
    let ix = interactor_with_git(git).with_delta_home(home_path(&home));
    session_from(&ix, "sess-1", &under_base("x7c1-delta-sess-1"), &used).await;

    let clones = ix.list_delta_home_clones().await;

    let failed = KeepReason::Failed("git error: clone work failed".into());
    assert_eq!(
        clones,
        vec![
            DeltaHomeClone {
                path: free.clone(),
                repository: "solo/tool".into(),
                removal_blocked: None,
                sessions: Vec::new(),
                has_ignored_files: true,
                erase_kept: None,
            },
            DeltaHomeClone {
                path: used.clone(),
                repository: "x7c1/delta".into(),
                removal_blocked: Some(KeepReason::InUseByAnotherSession),
                sessions: vec![DeltaHomeCloneSession {
                    id: "sess-1".into(),
                    title: None,
                    branch_at_launch: None,
                    state: DeltaHomeCloneSessionState::Closed,
                }],
                has_ignored_files: false,
                erase_kept: None,
            },
            DeltaHomeClone {
                path: dirty.clone(),
                repository: "x7c1/frieze".into(),
                removal_blocked: Some(KeepReason::Dirty),
                sessions: Vec::new(),
                has_ignored_files: false,
                erase_kept: Some(KeepReason::Dirty),
            },
            DeltaHomeClone {
                path: broken.clone(),
                repository: "x7c1/howan".into(),
                removal_blocked: Some(failed.clone()),
                sessions: Vec::new(),
                has_ignored_files: false,
                erase_kept: Some(failed),
            },
        ]
    );
    let git = ix.git_worktree_fake();
    let asked = git.clone_work_calls.lock().unwrap().clone();
    assert!(
        !asked
            .iter()
            .any(|path| path.contains("linked") || path.contains("mine")),
        "the user's clone is never asked about: {asked:?}"
    );
    assert!(
        !asked.contains(&used),
        "a clone a session uses needs no git to be kept"
    );
    assert!(git.removal_untouched());
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
}

/// The sizes are read separately from the list, one per listed clone, sorted by path;
/// a size that cannot be read carries the reason.
#[tokio::test]
async fn delta_home_clone_sizes_reads_each_listed_clone() {
    let home = tempfile::tempdir().unwrap();
    let small = delta_clone(home.path(), "solo", "tool");
    let unreadable = delta_clone(home.path(), "x7c1", "delta");
    let workspace = FakeWorkspace::default();
    workspace.sizes.lock().unwrap().push((small.clone(), 4096));
    let ix = interactor_with_workspace_and_git(workspace, FakeGitWorktree::default())
        .with_delta_home(home_path(&home));

    let sizes = ix.delta_home_clone_sizes().await;

    assert_eq!(
        sizes,
        vec![
            DeltaCloneSize {
                path: small,
                bytes: Ok(4096),
            },
            DeltaCloneSize {
                path: unreadable.clone(),
                bytes: Err(format!("workspace error: {unreadable}: no size scripted")),
            },
        ]
    );
}

/// Without a home there is nothing to list or size.
#[tokio::test]
async fn nothing_is_listed_without_a_home() {
    let ix = interactor_with_git(FakeGitWorktree::default());
    assert!(ix.list_delta_home_clones().await.is_empty());
    assert!(ix.delta_home_clone_sizes().await.is_empty());
}
