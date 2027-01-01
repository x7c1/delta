use crate::interactor::testing::*;
use crate::ports::{CloneWork, NewSession};
use crate::{DiskItem, KeepReason, KeptItem};

use super::support::{now, worktree_of};

/// `path`, resolved.
fn canonical(path: &std::path::Path) -> String {
    std::fs::canonicalize(path)
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

/// Create a clone at `<home>/repos/<owner>/<repo>`, returning its resolved
/// path.
fn make_clone(home: &std::path::Path, owner: &str, repo: &str) -> String {
    let path = home.join("repos").join(owner).join(repo);
    std::fs::create_dir_all(path.join(".git")).unwrap();
    canonical(&path)
}

/// Once every session is gone, erasing everything removes each clone under
/// Delta's home that holds no work, with its trust entry and the owner
/// directory it empties, and reports the clones that hold work as kept with
/// their reasons — a clone a removed session worked from included, since the
/// session's removal left it. The home that still holds a kept clone stays.
#[tokio::test]
async fn erase_everything_removes_clean_delta_clones_and_keeps_the_rest() {
    let home = tempfile::tempdir().unwrap();
    let used = make_clone(home.path(), "x7c1", "delta");
    let clean = make_clone(home.path(), "solo", "tool");
    let dirty = make_clone(home.path(), "x7c1", "other");
    let home_path = home.path().to_string_lossy().into_owned();
    let repos = canonical(&home.path().join("repos"));
    let workspace = FakeWorkspace::default();
    // What the fake cannot see on its own: the kept clone holds these.
    workspace.non_empty_dirs.lock().unwrap().extend([
        format!("{repos}/x7c1"),
        format!("{home_path}/repos"),
        home_path.clone(),
    ]);
    let git = FakeGitWorktree::default()
        .with_clone_work(&dirty, Scripted::Answer(Some(CloneWork::Uncommitted)));
    let ix = interactor_with_tmux_workspace_and_git(FakeTmux::default(), workspace, git)
        .with_delta_home(&home_path);
    ix.store()
        .register_session(NewSession {
            id: "sess-1".into(),
            cwd: worktree_of("sess-1"),
            transcript_path: "/transcripts/sess-1.jsonl".into(),
            branch_at_launch: Some("delta-sess-1".into()),
            repo_root: Some(used.clone()),
            repository_display_name: None,
        })
        .await
        .unwrap();

    let report = ix.erase_everything(now(), Some(&home_path)).await.unwrap();

    let mut removed_clones: Vec<_> = report.removed_clones().collect();
    removed_clones.sort();
    let mut expected_removed = vec![used.as_str(), clean.as_str()];
    expected_removed.sort();
    assert_eq!(removed_clones, expected_removed, "{:?}", report.removed);
    assert!(report
        .removed
        .contains(&DiskItem::TrustEntry(clean.clone())));
    assert_eq!(
        report.kept_leftovers,
        vec![KeptItem {
            item: DiskItem::Clone(dirty.clone()),
            reason: KeepReason::Dirty,
        }]
    );
    assert!(report.kept.is_empty(), "{:?}", report.kept);
    let mut asked = ix
        .git_worktree_fake()
        .clone_work_calls
        .lock()
        .unwrap()
        .clone();
    asked.sort();
    let mut expected = vec![used.clone(), clean.clone(), dirty];
    expected.sort();
    assert_eq!(asked, expected, "each clone is asked about once");
    let emptied = ix
        .workspace_fake()
        .removed_empty_dirs
        .lock()
        .unwrap()
        .clone();
    assert!(emptied.contains(&format!("{repos}/solo")), "{emptied:?}");
    assert!(!emptied.contains(&format!("{repos}/x7c1")), "{emptied:?}");
}

/// An `<owner>` or `<repo>` entry under Delta's home's `repos/` that is a
/// symlink to a directory elsewhere leads to the user's clones, not Delta's:
/// erasing everything never asks git about them, never removes them, and
/// does not report them.
#[tokio::test]
async fn erase_everything_never_follows_a_symlink_out_of_delta_home_repos() {
    let home = tempfile::tempdir().unwrap();
    let user_root = tempfile::tempdir().unwrap();
    for name in ["mine", "linked"] {
        std::fs::create_dir_all(user_root.path().join(name).join(".git")).unwrap();
    }
    let repos = home.path().join("repos");
    std::fs::create_dir_all(repos.join("x7c1")).unwrap();
    // An owner that is a symlink to the user's clone root, and a repository
    // that is a symlink to one of the user's clones.
    std::os::unix::fs::symlink(user_root.path(), repos.join("someone")).unwrap();
    std::os::unix::fs::symlink(user_root.path().join("linked"), repos.join("x7c1/linked")).unwrap();
    let home_path = home.path().to_string_lossy().into_owned();
    let ix = interactor_with_tmux_workspace_and_git(
        FakeTmux::default(),
        FakeWorkspace::default(),
        FakeGitWorktree::default(),
    )
    .with_delta_home(&home_path);

    let report = ix.erase_everything(now(), Some(&home_path)).await.unwrap();

    assert_eq!(report.removed_clones().count(), 0, "{:?}", report.removed);
    assert!(
        !report
            .kept_leftovers
            .iter()
            .any(|kept| matches!(kept.item, DiskItem::Clone(_))),
        "{:?}",
        report.kept_leftovers
    );
    assert!(ix
        .git_worktree_fake()
        .clone_work_calls
        .lock()
        .unwrap()
        .is_empty());
    assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
}
