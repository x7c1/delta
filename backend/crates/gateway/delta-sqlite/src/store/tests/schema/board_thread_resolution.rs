//! The forward migration of v23, which records whether the person resolved
//! each comment thread: every thread a database already keeps arrives
//! unresolved, with its comments and what the person has read of it intact.

use delta_model::{BoardId, CommentAuthor, CommentBody, CommentTarget, CommentThreadId, SessionId};
use delta_usecase::NewComment;

use super::super::super::SqliteStore;
use super::downgrade::downgrade_sql;
use super::read_user_version;

/// A database stamped 22 is migrated forward without a snapshot (the step is
/// additive): its threads are listed and read unresolved, still awaiting the
/// agent's reply and as read as they were, and can be resolved from then on.
#[tokio::test]
async fn a_v22_database_gains_the_thread_state_with_every_thread_unresolved() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v22.sqlite");
    let path_str = path.to_str().unwrap();
    let board = BoardId::from("b-1");
    let session = SessionId::from("sess-a");

    {
        let store = SqliteStore::open(path_str).unwrap();
        for (thread, author) in [
            ("t-1", CommentAuthor::Person),
            ("t-2", CommentAuthor::Agent),
        ] {
            let started = store
                .start_comment_thread(
                    &board,
                    &CommentThreadId::from(thread),
                    &CommentTarget::Node("api".into()),
                    NewComment {
                        author,
                        session_id: &session,
                        body: &CommentBody::parse("Why?".to_owned()).unwrap(),
                    },
                )
                .await
                .unwrap();
            assert!(started);
        }
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(22)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 22);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);
    let backups: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .filter_map(|entry| entry.ok())
        .filter(|entry| entry.file_name().to_string_lossy().contains(".bak-"))
        .collect();
    assert!(backups.is_empty(), "an additive step takes no snapshot");

    let mut listed = store.comment_threads(&board).await.unwrap();
    listed.sort_by(|a, b| a.id.as_str().cmp(b.id.as_str()));
    let states: Vec<(&str, bool, bool, bool)> = listed
        .iter()
        .map(|thread| {
            (
                thread.id.as_str(),
                thread.resolved,
                thread.awaits_reply(),
                thread.unread_by_person,
            )
        })
        .collect();
    assert_eq!(
        states,
        vec![("t-1", false, true, false), ("t-2", false, false, true)],
        "each thread is unresolved, and otherwise as it was"
    );
    for thread in ["t-1", "t-2"] {
        let read = store
            .comment_thread(&board, &CommentThreadId::from(thread))
            .await
            .unwrap()
            .expect("the thread is kept");
        assert!(!read.resolved, "{thread}");
        assert_eq!(read.comments.len(), 1, "{thread}");
    }

    // The state is written through the normal path from then on.
    assert!(store
        .set_comment_thread_resolved(&board, &CommentThreadId::from("t-1"), true)
        .await
        .unwrap());
    let read = store
        .comment_thread(&board, &CommentThreadId::from("t-1"))
        .await
        .unwrap()
        .unwrap();
    assert!(read.resolved);
}
