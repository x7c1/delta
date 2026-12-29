//! Delta's own clones in its home, listed beside the session history and
//! the clone roots.

use delta_model::SessionId;

use super::support::*;
use crate::interactor::testing::*;

#[tokio::test]
async fn a_clone_in_deltas_home_is_listed() {
    let home = tempfile::tempdir().unwrap();
    let clone_path = make_delta_home_clone(home.path(), "x7c1", "delta").await;
    let git = FakeGitWorktree::default().with_origin_url(&clone_path, "git@github.com:x7c1/delta");
    let ix = interactor_with_git(git).with_delta_home(home.path().to_str().unwrap());

    let repos = ix.list_repositories().await.unwrap();

    assert_eq!(repos.len(), 1, "{repos:?}");
    assert_eq!(repos[0].identity_key, "github.com/x7c1/delta");
    assert_eq!(repos[0].recently_used_clone_path, clone_path);
    assert_eq!(repos[0].clones.len(), 1);
    assert!(repos[0].clones[0].last_opened_at.is_none());
    assert!(
        ix.store().list_clone_roots().await.unwrap().is_empty(),
        "Delta's home is not a registered clone root"
    );
}

#[tokio::test]
async fn clones_in_progress_and_non_git_directories_in_deltas_home_are_not_listed() {
    let home = tempfile::tempdir().unwrap();
    // A clone still being assembled, one an earlier version left under its
    // old marker, and a directory with no `.git`.
    let _ = make_delta_home_clone(home.path(), "x7c1", ".delta-clone+delta").await;
    let _ = make_delta_home_clone(home.path(), "x7c1", ".delta-clone-tmp-coffret").await;
    std::fs::create_dir_all(home.path().join("repos/x7c1/plain")).unwrap();
    let ix = interactor_with_git(FakeGitWorktree::default())
        .with_delta_home(home.path().to_str().unwrap());

    let repos = ix.list_repositories().await.unwrap();

    assert!(repos.is_empty(), "nothing listable, got {repos:?}");
}

#[tokio::test]
async fn a_clone_in_deltas_home_whose_name_begins_with_a_dot_is_listed() {
    let home = tempfile::tempdir().unwrap();
    let clone_path = make_delta_home_clone(home.path(), "x7c1", ".github").await;
    let git =
        FakeGitWorktree::default().with_origin_url(&clone_path, "git@github.com:x7c1/.github");
    let ix = interactor_with_git(git).with_delta_home(home.path().to_str().unwrap());

    let repos = ix.list_repositories().await.unwrap();

    assert_eq!(repos.len(), 1, "{repos:?}");
    assert_eq!(repos[0].recently_used_clone_path, clone_path);
}

#[tokio::test]
async fn a_repository_in_deltas_home_and_under_a_clone_root_is_one_repository() {
    let home = tempfile::tempdir().unwrap();
    let root = tempfile::tempdir().unwrap();
    let home_clone = make_delta_home_clone(home.path(), "x7c1", "delta").await;
    let root_clone = make_git_child(root.path(), "delta").await;
    let git = FakeGitWorktree::default()
        .with_origin_url(&home_clone, "git@github.com:x7c1/delta")
        .with_origin_url(&root_clone, "https://github.com/x7c1/delta.git");
    let ix = interactor_with_git(git).with_delta_home(home.path().to_str().unwrap());
    ix.store()
        .insert_clone_root(root.path().to_str().unwrap())
        .await
        .unwrap();

    let repos = ix.list_repositories().await.unwrap();

    assert_eq!(repos.len(), 1, "{repos:?}");
    let mut paths: Vec<&str> = repos[0].clones.iter().map(|c| c.path.as_str()).collect();
    paths.sort();
    let mut expected = vec![home_clone.as_str(), root_clone.as_str()];
    expected.sort();
    assert_eq!(paths, expected);
}

#[tokio::test]
async fn a_clone_in_deltas_home_already_in_session_history_is_not_added_twice() {
    let home = tempfile::tempdir().unwrap();
    let clone_path = make_delta_home_clone(home.path(), "x7c1", "delta").await;
    let git = FakeGitWorktree::default().with_origin_url(&clone_path, "git@github.com:x7c1/delta");
    let ix = interactor_with_git(git).with_delta_home(home.path().to_str().unwrap());
    ix.store()
        .insert_spawning_session(SpawningSession {
            branch_at_launch: Some("main"),
            repo_root: Some(&clone_path),
            requested_workdir: Some(&clone_path),
            ..spawning_session(&SessionId::from("s1"), &clone_path)
        })
        .await
        .unwrap();

    let repos = ix.list_repositories().await.unwrap();

    assert_eq!(repos.len(), 1, "{repos:?}");
    assert_eq!(repos[0].clones.len(), 1, "one path, one clone");
    assert!(
        repos[0].clones[0].last_opened_at.is_some(),
        "the session-derived entry, with its recency, is the one kept"
    );
}

#[tokio::test]
async fn a_home_without_repos_leaves_the_list_unchanged() {
    let home = tempfile::tempdir().unwrap();
    let git =
        || FakeGitWorktree::default().with_origin_url(EXISTING_DIR, "git@github.com:x7c1/delta");
    let id = SessionId::from("s1");
    let session = SpawningSession {
        branch_at_launch: Some("main"),
        repo_root: Some(EXISTING_DIR),
        requested_workdir: Some(EXISTING_DIR),
        ..spawning_session(&id, EXISTING_DIR)
    };
    let without_home = interactor_with_git(git());
    without_home
        .store()
        .insert_spawning_session(session.clone())
        .await
        .unwrap();
    let with_home = interactor_with_git(git()).with_delta_home(home.path().to_str().unwrap());
    with_home
        .store()
        .insert_spawning_session(session)
        .await
        .unwrap();

    let listed = with_home.list_repositories().await.unwrap();
    assert_eq!(listed.len(), 1, "the session's repository is listed");
    assert_eq!(listed, without_home.list_repositories().await.unwrap());
}
