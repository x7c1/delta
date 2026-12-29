//! A clone a `preparing` session of the same repository awaits is kept when
//! another session's removal considers it — while the clone runs, and once it
//! has finished but the launch has not yet written the clone into the waiting
//! session's row as its `repo_root`. The waiting row names the clone by the
//! path the clone was located at, which need not be the resolved path the
//! removal compares, so the wait itself is what counts.

use delta_model::SessionId;

use crate::interactor::testing::*;
use crate::ports::PreparingSession;
use crate::{DiskItem, KeepReason, KeptItem, RepositoryRef};

use super::removal_support::{closed_session, worktree_path, DeltaHome};

/// Insert `id` as a session that waits for Delta to clone `owner/name` into
/// `clone_path` — the row a repository start writes before the launch.
async fn preparing_session(
    ix: &TestInteractor,
    id: &str,
    owner: &str,
    name: &str,
    clone_path: &str,
) {
    ix.store()
        .insert_preparing_session(PreparingSession {
            id: &SessionId::from(id),
            clone_path,
            repository: &RepositoryRef {
                owner: owner.to_owned(),
                name: name.to_owned(),
            },
            provider: crate::AgentProvider::Claude,
            pull_request_number: None,
        })
        .await
        .unwrap();
}

#[tokio::test]
async fn delete_session_keeps_a_delta_clone_a_preparing_session_awaits() {
    // The waiting row reaches the clone through a symlink to the home (the
    // home the server was given), and names the repository in another case:
    // neither its `cwd` nor its slug is byte-for-byte what the removal holds.
    for (owner, name) in [("x7c1", "delta"), ("X7C1", "Delta")] {
        let home = DeltaHome::new();
        let clone = home.clone("x7c1", "delta");
        let link_dir = tempfile::tempdir().unwrap();
        let linked_home = link_dir.path().join("home");
        std::os::unix::fs::symlink(home.path(), &linked_home).unwrap();
        let located = linked_home
            .join("repos")
            .join(owner)
            .join(name)
            .to_string_lossy()
            .into_owned();
        let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home.path());
        let path = worktree_path("sess-1");
        let id = closed_session(&ix, "sess-1", &path, Some(&clone), Some("delta-sess-1")).await;
        // Its clone has finished (it is on disk), and its row still awaits
        // the repository: the launch has not written its `repo_root`.
        preparing_session(&ix, "sess-waiting", owner, name, &located).await;

        let removal = ix.delete_session(&id).await.unwrap();

        assert_eq!(
            removal.kept,
            vec![KeptItem {
                item: DiskItem::Clone(clone.clone()),
                reason: KeepReason::InUseByAnotherSession,
            }],
            "awaited as {owner}/{name}"
        );
        assert!(!removal.removed.contains(&DiskItem::Clone(clone.clone())));
        assert!(ix.workspace_fake().removed_trees.lock().unwrap().is_empty());
        assert!(ix
            .git_worktree_fake()
            .clone_work_calls
            .lock()
            .unwrap()
            .is_empty());
    }
}

/// A session waiting for another repository's clone does not keep this one.
#[tokio::test]
async fn a_preparing_session_of_another_repository_does_not_keep_the_clone() {
    let home = DeltaHome::new();
    let clone = home.clone("x7c1", "delta");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home.path());
    let path = worktree_path("sess-1");
    let id = closed_session(&ix, "sess-1", &path, Some(&clone), Some("delta-sess-1")).await;
    let other = format!("{}/repos/x7c1/coffret", home.path());
    preparing_session(&ix, "sess-waiting", "x7c1", "coffret", &other).await;

    let removal = ix.delete_session(&id).await.unwrap();

    assert!(removal.kept.is_empty(), "{:?}", removal.kept);
    assert!(removal.removed.contains(&DiskItem::Clone(clone)));
}
