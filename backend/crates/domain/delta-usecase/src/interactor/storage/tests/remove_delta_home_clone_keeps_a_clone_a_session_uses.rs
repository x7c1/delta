use crate::interactor::testing::*;
use crate::{DeltaCloneRemoval, KeepReason};

use super::support::{delta_clone, home_path, session_from, under_base, waiting_session};

/// A clone a listed session uses is kept, and git is not asked about it —
/// whether the session has it as its repository or works in the clone
/// itself, and although it is closed, since a closed session can be resumed.
#[tokio::test]
async fn remove_delta_home_clone_keeps_a_clone_a_session_uses() {
    for uses_it_as_cwd in [false, true] {
        let home = tempfile::tempdir().unwrap();
        let clone = delta_clone(home.path(), "x7c1", "delta");
        let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home_path(&home));
        let cwd = if uses_it_as_cwd {
            clone.clone()
        } else {
            under_base("x7c1-delta-sess-1")
        };
        session_from(&ix, "sess-1", &cwd, &clone).await;

        let removal = ix.remove_delta_home_clone(&clone).await.unwrap();

        assert_eq!(
            removal,
            DeltaCloneRemoval::Kept(KeepReason::InUseByAnotherSession),
            "uses it as its cwd: {uses_it_as_cwd}"
        );
        assert!(ix
            .git_worktree_fake()
            .clone_work_calls
            .lock()
            .unwrap()
            .is_empty());
        assert!(ix.git_worktree_fake().removal_untouched());
        assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
    }
}

/// A clone a session still waits for — its row names the repository, in any
/// case, and the clone through a symlink to the home — is kept too: the wait
/// itself counts, before the launch writes the clone into the row.
#[tokio::test]
async fn remove_delta_home_clone_keeps_a_clone_a_waiting_session_awaits() {
    for (owner, name) in [("x7c1", "delta"), ("X7C1", "Delta")] {
        let home = tempfile::tempdir().unwrap();
        let clone = delta_clone(home.path(), "x7c1", "delta");
        let links = tempfile::tempdir().unwrap();
        let linked_home = links.path().join("home");
        std::os::unix::fs::symlink(home.path(), &linked_home).unwrap();
        let located = linked_home
            .join("repos")
            .join(owner)
            .join(name)
            .to_string_lossy()
            .into_owned();
        let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home_path(&home));
        waiting_session(&ix, "sess-waiting", owner, name, &located).await;

        let removal = ix.remove_delta_home_clone(&clone).await.unwrap();

        assert_eq!(
            removal,
            DeltaCloneRemoval::Kept(KeepReason::InUseByAnotherSession),
            "awaited as {owner}/{name}"
        );
        assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
    }
}

/// A session waiting for another repository does not keep this clone.
#[tokio::test]
async fn a_session_waiting_for_another_repository_does_not_keep_the_clone() {
    let home = tempfile::tempdir().unwrap();
    let clone = delta_clone(home.path(), "x7c1", "delta");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home_path(&home));
    let other = format!("{}/repos/x7c1/coffret", home_path(&home));
    waiting_session(&ix, "sess-waiting", "x7c1", "coffret", &other).await;

    let removal = ix.remove_delta_home_clone(&clone).await.unwrap();

    assert!(
        matches!(removal, DeltaCloneRemoval::Removed { .. }),
        "{removal:?}"
    );
}

/// A clone that became used after the list was read — a session started on
/// it while the confirmation was open — is kept: the removal checks again
/// right before it removes.
#[tokio::test]
async fn remove_delta_home_clone_keeps_a_clone_that_became_used_after_the_list() {
    let home = tempfile::tempdir().unwrap();
    let clone = delta_clone(home.path(), "x7c1", "delta");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home_path(&home));
    let listed = ix.list_delta_home_clones().await;
    assert_eq!(listed[0].removal_blocked, None, "removable when listed");

    session_from(
        &ix,
        "sess-late",
        &under_base("x7c1-delta-sess-late"),
        &clone,
    )
    .await;
    let removal = ix.remove_delta_home_clone(&clone).await.unwrap();

    assert_eq!(
        removal,
        DeltaCloneRemoval::Kept(KeepReason::InUseByAnotherSession)
    );
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
}
