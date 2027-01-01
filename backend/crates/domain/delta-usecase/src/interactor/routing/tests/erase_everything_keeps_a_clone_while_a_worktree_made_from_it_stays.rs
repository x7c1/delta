use crate::interactor::testing::*;
use crate::ports::NewSession;
use crate::{DiskItem, KeepReason, KeptItem};

use super::support::{make_clone, now, under_base, worktree_of};

/// A clone a session's clean worktree and a dirty leftover worktree are both
/// made from: removing the session leaves the clone alone (a session's
/// removal never takes its clone), and the erase asks about it once the
/// leftovers are settled. The dirty leftover stays, so the clone stays too,
/// reported among the leftovers with the worktree left as the reason.
#[tokio::test]
async fn erase_everything_keeps_a_clone_while_a_worktree_made_from_it_stays() {
    let home = tempfile::tempdir().unwrap();
    let clone = make_clone(home.path(), "solo", "tool");
    let home_path = home.path().to_string_lossy().into_owned();
    let (session_wt, leftover_wt) = (worktree_of("sess-1"), under_base("leftover"));
    let workspace = FakeWorkspace::default().with_children(TEST_WORKTREE_BASE, &["leftover"]);
    let git = FakeGitWorktree::default()
        .with_inspection(&session_wt, &clone, false)
        .with_inspection(&leftover_wt, &clone, true)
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

    assert_eq!(
        report.removed_worktrees().collect::<Vec<_>>(),
        [session_wt.as_str()]
    );
    assert_eq!(report.removed_clones().count(), 0, "{:?}", report.removed);
    assert!(report.kept.is_empty(), "{:?}", report.kept);
    assert_eq!(
        report.kept_leftovers,
        vec![
            KeptItem {
                item: DiskItem::Worktree(leftover_wt),
                reason: KeepReason::Dirty,
            },
            KeptItem {
                item: DiskItem::Clone(clone.clone()),
                reason: KeepReason::WorktreeLeft,
            },
        ]
    );
    assert_eq!(
        *ix.git_worktree_fake().clone_work_calls.lock().unwrap(),
        vec![clone],
        "asked once, after the leftovers, and not by the session's removal"
    );
}
