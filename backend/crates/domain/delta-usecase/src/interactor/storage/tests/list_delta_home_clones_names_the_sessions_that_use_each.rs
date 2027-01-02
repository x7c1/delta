use crate::interactor::testing::*;
use crate::{DeltaHomeClone, DeltaHomeCloneSession, DeltaHomeCloneSessionState, KeepReason};

use super::support::{
    delta_clone, home_path, session_from, session_on, under_base, waiting_session,
};

/// Each listed clone names the sessions that use it — open, closed, or
/// waiting for the clone — and they are exactly the sessions that keep it:
/// a clone lists sessions exactly when it is kept as in use, and a clone no
/// session uses lists none.
#[tokio::test]
async fn list_delta_home_clones_names_the_sessions_that_use_each() {
    let home = tempfile::tempdir().unwrap();
    let free = delta_clone(home.path(), "solo", "tool");
    let used = delta_clone(home.path(), "x7c1", "delta");
    let awaited = delta_clone(home.path(), "x7c1", "frieze");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home_path(&home));

    // Open: a launch in flight is live; its row is pointed at the clone.
    ix.new_session().await.unwrap();
    let open = ix.pending_session_ids().await.remove(0);
    {
        let mut g = ix.store().inner.lock().unwrap();
        let row = g.sessions.iter_mut().find(|s| s.id == open).unwrap();
        row.cwd = used.clone();
    }
    // Closed: one works in a worktree cut from the clone, one in the clone.
    session_from(
        &ix,
        "sess-closed",
        &under_base("x7c1-delta-sess-closed"),
        &used,
    )
    .await;
    session_on(&ix, "sess-in-clone", &used, Some("feature/x")).await;
    // Waiting: it awaits the clone of x7c1/frieze, and names it as its cwd
    // too, yet is listed once.
    waiting_session(&ix, "sess-waiting", "x7c1", "frieze", &awaited).await;
    // A session elsewhere uses none of them.
    session_from(&ix, "sess-other", "/elsewhere", "/elsewhere").await;

    let clones = ix.list_delta_home_clones().await;

    let by_path =
        |path: &str| -> &DeltaHomeClone { clones.iter().find(|clone| clone.path == path).unwrap() };
    let mut listed = by_path(&used).sessions.clone();
    listed.sort_by(|a, b| a.id.as_str().cmp(b.id.as_str()));
    let mut expected = vec![
        DeltaHomeCloneSession {
            id: open.clone(),
            title: None,
            branch_at_launch: None,
            state: DeltaHomeCloneSessionState::Open,
        },
        DeltaHomeCloneSession {
            id: "sess-closed".into(),
            title: None,
            branch_at_launch: None,
            state: DeltaHomeCloneSessionState::Closed,
        },
        DeltaHomeCloneSession {
            id: "sess-in-clone".into(),
            title: None,
            branch_at_launch: Some("feature/x".into()),
            state: DeltaHomeCloneSessionState::Closed,
        },
    ];
    expected.sort_by(|a, b| a.id.as_str().cmp(b.id.as_str()));
    assert_eq!(listed, expected);
    assert_eq!(
        by_path(&awaited).sessions,
        vec![DeltaHomeCloneSession {
            id: "sess-waiting".into(),
            title: None,
            branch_at_launch: None,
            state: DeltaHomeCloneSessionState::Waiting,
        }]
    );
    assert_eq!(by_path(&free).sessions, Vec::new());
    assert_eq!(by_path(&free).removal_blocked, None);
    for clone in &clones {
        assert_eq!(
            !clone.sessions.is_empty(),
            clone.removal_blocked == Some(KeepReason::InUseByAnotherSession),
            "the sessions listed are the ones that keep {}",
            clone.path
        );
    }
}

/// A clone reached both by its resolved path and through a symlinked home
/// lists a session found under either path once.
#[tokio::test]
async fn a_session_found_under_both_paths_of_a_clone_is_listed_once() {
    let home = tempfile::tempdir().unwrap();
    let clone = delta_clone(home.path(), "x7c1", "delta");
    let links = tempfile::tempdir().unwrap();
    let linked_home = links.path().join("home");
    std::os::unix::fs::symlink(home.path(), &linked_home).unwrap();
    let configured = linked_home
        .join("repos/x7c1/delta")
        .to_string_lossy()
        .into_owned();
    let ix = interactor_with_git(FakeGitWorktree::default())
        .with_delta_home(linked_home.to_string_lossy().into_owned());
    // Its repository by the resolved path, its directory by the configured one.
    session_from(&ix, "sess-1", &configured, &clone).await;
    session_from(&ix, "sess-2", &configured, &configured).await;

    let clones = ix.list_delta_home_clones().await;

    assert_eq!(clones.len(), 1);
    let ids: Vec<&str> = clones[0].sessions.iter().map(|s| s.id.as_str()).collect();
    assert_eq!(ids, vec!["sess-1", "sess-2"]);
}

/// A clone's sessions come most recently active first across all of them: a
/// waiting session more recently active than those found by path comes first,
/// and one that both names the clone and waits for it comes once, as waiting.
#[tokio::test]
async fn a_clones_sessions_come_most_recently_active_first_waiting_ones_included() {
    let home = tempfile::tempdir().unwrap();
    let clone = delta_clone(home.path(), "x7c1", "delta");
    let ix = interactor_with_git(FakeGitWorktree::default()).with_delta_home(home_path(&home));
    session_from(&ix, "sess-old", &clone, &clone).await;
    session_from(&ix, "sess-mid", &clone, &clone).await;
    // Found by the wait alone: its row names the clone by another path.
    waiting_session(&ix, "sess-waiting", "x7c1", "delta", "/located/x7c1/delta").await;
    // Found by its directory and by the wait.
    waiting_session(&ix, "sess-both", "x7c1", "delta", &clone).await;
    {
        let mut g = ix.store().inner.lock().unwrap();
        for (id, at) in [
            ("sess-old", "2026-01-01T00:00:00Z"),
            ("sess-mid", "2026-02-01T00:00:00Z"),
            ("sess-both", "2026-03-01T00:00:00Z"),
            ("sess-waiting", "2026-04-01T00:00:00Z"),
        ] {
            let row = g.sessions.iter_mut().find(|s| s.id.as_str() == id).unwrap();
            row.created_at = at.into();
        }
    }

    let clones = ix.list_delta_home_clones().await;

    assert_eq!(clones.len(), 1);
    let listed: Vec<(&str, DeltaHomeCloneSessionState)> = clones[0]
        .sessions
        .iter()
        .map(|s| (s.id.as_str(), s.state))
        .collect();
    assert_eq!(
        listed,
        vec![
            ("sess-waiting", DeltaHomeCloneSessionState::Waiting),
            ("sess-both", DeltaHomeCloneSessionState::Waiting),
            ("sess-mid", DeltaHomeCloneSessionState::Closed),
            ("sess-old", DeltaHomeCloneSessionState::Closed),
        ]
    );
}
