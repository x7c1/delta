use crate::interactor::testing::*;
use crate::ports::NewSession;
use crate::DiskItem;

use super::support::{make_clone, now, under_base, worktree_of};

/// A clone a session's clean worktree and a clean leftover worktree (one no
/// session row names) are both made from: removing the session finds the
/// leftover still made from the clone and keeps it, but once the leftover is
/// removed the clone holds no work, so the erase asks again and removes it —
/// as its preview lists it — instead of reporting it kept for a worktree that is
/// gone.
#[tokio::test]
async fn erase_everything_removes_a_clone_once_its_leftover_worktree_goes() {
    let home = tempfile::tempdir().unwrap();
    let clone = make_clone(home.path(), "solo", "tool");
    let home_path = home.path().to_string_lossy().into_owned();
    let (session_wt, leftover_wt) = (worktree_of("sess-1"), under_base("leftover"));
    let workspace = FakeWorkspace::default().with_children(TEST_WORKTREE_BASE, &["leftover"]);
    let git = FakeGitWorktree::default()
        .with_inspection(&session_wt, &clone, false)
        .with_inspection(&leftover_wt, &clone, false)
        .with_clone_worktrees(&clone, &[&session_wt, &leftover_wt]);
    let ix = interactor_with_tmux_workspace_and_git(FakeTmux::default(), workspace, git)
        .with_delta_home(&home_path);
    ix.store()
        .register_session(NewSession {
            id: "sess-1".into(),
            cwd: session_wt.clone(),
            transcript_path: "/transcripts/sess-1.jsonl".into(),
            branch_at_launch: Some("delta-sess-1".into()),
            repo_root: Some(clone.clone()),
            repository_display_name: None,
        })
        .await
        .unwrap();

    let report = ix.erase_everything(now(), Some(&home_path)).await.unwrap();

    let mut worktrees: Vec<_> = report.removed_worktrees().collect();
    worktrees.sort();
    let mut expected = vec![leftover_wt.as_str(), session_wt.as_str()];
    expected.sort();
    assert_eq!(worktrees, expected);
    assert_eq!(
        report.removed_clones().collect::<Vec<_>>(),
        [clone.as_str()],
        "{:?}",
        report.removed
    );
    assert!(report
        .removed
        .contains(&DiskItem::TrustEntry(clone.clone())));
    assert!(report.kept.is_empty(), "{:?}", report.kept);
    assert!(
        report.kept_leftovers.is_empty(),
        "{:?}",
        report.kept_leftovers
    );
    assert_eq!(
        *ix.git_worktree_fake().clone_work_calls.lock().unwrap(),
        vec![clone.clone(), clone],
        "asked once while the leftover was there, and again once it was gone"
    );
}
