use crate::interactor::testing::*;
use crate::ports::NewSession;
use crate::{DiskItem, KeepReason, KeptItem, SessionKeptItem};

use super::support::{make_clone, now, under_base, worktree_of};

/// A clone a session's clean worktree and a dirty leftover worktree are both
/// made from: removing the session keeps the clone for the leftover, and the
/// erase asks again once the leftovers are settled. The dirty leftover stays,
/// so the clone stays too, still reported against the session that kept it
/// rather than moved among the leftovers.
#[tokio::test]
async fn erase_everything_keeps_a_clone_with_its_session_while_a_worktree_stays() {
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
    assert_eq!(
        report.kept,
        vec![SessionKeptItem {
            session_id: "sess-1".into(),
            kept: KeptItem {
                item: DiskItem::Clone(clone.clone()),
                reason: KeepReason::WorktreeLeft,
            },
        }]
    );
    assert_eq!(
        report.kept_leftovers,
        vec![KeptItem {
            item: DiskItem::Worktree(leftover_wt),
            reason: KeepReason::Dirty,
        }]
    );
    assert_eq!(
        *ix.git_worktree_fake().clone_work_calls.lock().unwrap(),
        vec![clone.clone(), clone],
        "asked once by the session's removal, and again after the leftovers"
    );
}
