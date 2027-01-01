//! The forward migration of v23, which records whether the person resolved
//! each discussion: every discussion a database already keeps arrives
//! unresolved, with its comments and what the person has read of it intact.

use delta_model::{BoardId, CommentAuthor, CommentBody, CommentTarget, DiscussionId, SessionId};
use delta_usecase::NewComment;

use super::super::super::SqliteStore;
use super::downgrade::downgrade_sql;
use super::read_user_version;

/// A database stamped 22 is migrated forward: its discussions are listed and
/// read unresolved, still awaiting the agent's reply and as read as they were,
/// and can be resolved from then on.
#[tokio::test]
async fn a_v22_database_gains_the_discussion_state_with_every_discussion_unresolved() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v22.sqlite");
    let path_str = path.to_str().unwrap();
    let board = BoardId::from("b-1");
    let session = SessionId::from("sess-a");

    {
        let store = SqliteStore::open(path_str).unwrap();
        for (discussion, author) in [
            ("t-1", CommentAuthor::Person),
            ("t-2", CommentAuthor::Agent),
        ] {
            let started = store
                .start_discussion(
                    &board,
                    &DiscussionId::from(discussion),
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

    let mut listed = store.discussions(&board).await.unwrap();
    listed.sort_by(|a, b| a.id.as_str().cmp(b.id.as_str()));
    let states: Vec<(&str, bool, bool, bool)> = listed
        .iter()
        .map(|discussion| {
            (
                discussion.id.as_str(),
                discussion.resolved,
                discussion.awaits_reply(),
                discussion.unread_by_person,
            )
        })
        .collect();
    assert_eq!(
        states,
        vec![("t-1", false, true, false), ("t-2", false, false, true)],
        "each discussion is unresolved, and otherwise as it was"
    );
    for discussion in ["t-1", "t-2"] {
        let read = store
            .discussion(&board, &DiscussionId::from(discussion))
            .await
            .unwrap()
            .expect("the discussion is kept");
        assert!(!read.resolved, "{discussion}");
        assert_eq!(read.comments.len(), 1, "{discussion}");
    }

    // The state is written through the normal path from then on.
    assert!(store
        .set_discussion_resolved(&board, &DiscussionId::from("t-1"), true)
        .await
        .unwrap());
    let read = store
        .discussion(&board, &DiscussionId::from("t-1"))
        .await
        .unwrap()
        .unwrap();
    assert!(read.resolved);
}
