use crate::interactor::testing::*;
use crate::ports::CloneWork;
use crate::{DeltaHomeClone, KeepReason};

use super::support::{make_clone, under_base, REPO_ROOT};

/// The preview asks about each clone as the erase will find it, after it has
/// removed the clean worktrees under the worktree base: a clone whose only
/// worktrees are such ones (a session's and a leftover) is listed among the
/// clones to remove, and git is told to disregard exactly the clean
/// worktrees git knows. Nothing is removed.
#[tokio::test]
async fn the_erase_preview_lists_a_clone_whose_clean_worktrees_the_erase_removes_as_removed() {
    let home = tempfile::tempdir().unwrap();
    let clone = make_clone(home.path(), "solo", "tool");
    let (session_wt, leftover_wt) = (under_base("solo-tool-sess-1"), under_base("leftover"));
    let workspace = FakeWorkspace::default().with_children(
        TEST_WORKTREE_BASE,
        &["solo-tool-sess-1", "leftover", "dirty", "stray"],
    );
    let git = FakeGitWorktree::default()
        .with_inspection(&session_wt, &clone, false)
        .with_inspection(&leftover_wt, &clone, false)
        .with_inspection(&under_base("dirty"), REPO_ROOT, true)
        .with_clone_worktrees(&clone, &[&session_wt, &leftover_wt]);
    let ix = interactor_with_workspace_and_git(workspace, git)
        .with_delta_home(home.path().to_string_lossy().into_owned());

    let preview = ix.preview_delta_home_clones().await;

    assert_eq!(
        preview,
        vec![DeltaHomeClone {
            path: clone.clone(),
            kept: None,
        }]
    );
    let git = ix.git_worktree_fake();
    assert_eq!(
        *git.clone_work_disregarding_calls.lock().unwrap(),
        vec![(clone, vec![session_wt, leftover_wt])],
        "only the clean worktrees git knows are set aside: not the dirty one, \
         nor the directory git does not know"
    );
    assert!(git.removal_untouched());
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
}

/// A clone a worktree the erase keeps is made from stays in the middle group
/// (`WorktreeLeft`): a dirty worktree under the base, a directory there git
/// does not know, or a worktree outside the base — even when its other
/// worktrees are clean ones the erase removes. Past its worktrees, a clone's
/// own work still keeps it.
#[tokio::test]
async fn the_erase_preview_keeps_a_clone_a_worktree_the_erase_keeps_is_made_from() {
    let home = tempfile::tempdir().unwrap();
    let with_dirty = make_clone(home.path(), "x7c1", "delta");
    let with_unknown = make_clone(home.path(), "x7c1", "frieze");
    let with_outside = make_clone(home.path(), "x7c1", "howan");
    let uncommitted = make_clone(home.path(), "x7c1", "zatto");
    let (clean, dirty, unknown, clean_too) = (
        under_base("clean"),
        under_base("dirty"),
        under_base("unknown"),
        under_base("clean-too"),
    );
    let workspace = FakeWorkspace::default().with_children(
        TEST_WORKTREE_BASE,
        &["clean", "dirty", "unknown", "clean-too"],
    );
    let git = FakeGitWorktree::default()
        .with_inspection(&clean, &with_dirty, false)
        .with_inspection(&dirty, &with_dirty, true)
        .with_inspection(&clean_too, &uncommitted, false)
        .with_clone_worktrees(&with_dirty, &[&clean, &dirty])
        .with_clone_worktrees(&with_unknown, &[&unknown])
        .with_clone_worktrees(&with_outside, &["/elsewhere/howan-wt"])
        .with_clone_worktrees(&uncommitted, &[&clean_too])
        .with_clone_work(&uncommitted, Scripted::Answer(Some(CloneWork::Uncommitted)));
    let ix = interactor_with_workspace_and_git(workspace, git)
        .with_delta_home(home.path().to_string_lossy().into_owned());

    let mut preview = ix.preview_delta_home_clones().await;
    preview.sort_by(|a, b| a.path.cmp(&b.path));

    let mut expected = vec![
        DeltaHomeClone {
            path: with_dirty,
            kept: Some(KeepReason::WorktreeLeft),
        },
        DeltaHomeClone {
            path: with_unknown,
            kept: Some(KeepReason::WorktreeLeft),
        },
        DeltaHomeClone {
            path: with_outside,
            kept: Some(KeepReason::WorktreeLeft),
        },
        DeltaHomeClone {
            path: uncommitted,
            kept: Some(KeepReason::Dirty),
        },
    ];
    expected.sort_by(|a, b| a.path.cmp(&b.path));
    assert_eq!(preview, expected);
    assert!(ix.git_worktree_fake().removal_untouched());
}
