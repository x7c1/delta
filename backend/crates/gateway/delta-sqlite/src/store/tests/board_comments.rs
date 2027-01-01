//! Discussions on boards: what starting one and replying writes, what a
//! listing and a read answer, what the person has read, and what deleting a
//! discussion takes with it.

use delta_model::{BoardId, CommentAuthor, CommentBody, CommentTarget, DiscussionId, SessionId};
use delta_usecase::NewComment;

use super::super::SqliteStore;

fn body(text: &str) -> CommentBody {
    CommentBody::parse(text.to_owned()).unwrap()
}

/// Start the discussion `discussion` on `target` of `board` with `text` by
/// `author`.
async fn start(
    store: &SqliteStore,
    board: &str,
    discussion: &str,
    target: CommentTarget,
    author: CommentAuthor,
    text: &str,
) -> bool {
    store
        .start_discussion(
            &BoardId::from(board),
            &DiscussionId::from(discussion),
            &target,
            NewComment {
                author,
                session_id: &SessionId::from("sess-a"),
                body: &body(text),
            },
        )
        .await
        .unwrap()
}

async fn reply(
    store: &SqliteStore,
    board: &str,
    discussion: &str,
    author: CommentAuthor,
    text: &str,
) -> bool {
    store
        .add_comment(
            &BoardId::from(board),
            &DiscussionId::from(discussion),
            NewComment {
                author,
                session_id: &SessionId::from("sess-b"),
                body: &body(text),
            },
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn a_discussion_and_its_comments_are_read_back_in_order() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("api".into());
    assert!(
        start(
            &store,
            "b-1",
            "t-1",
            node.clone(),
            CommentAuthor::Person,
            "why?"
        )
        .await
    );
    assert!(
        reply(
            &store,
            "b-1",
            "t-1",
            CommentAuthor::Agent,
            "because\nof load"
        )
        .await
    );
    assert!(reply(&store, "b-1", "t-1", CommentAuthor::Person, "ok").await);

    let discussion = store
        .discussion(&BoardId::from("b-1"), &DiscussionId::from("t-1"))
        .await
        .unwrap()
        .expect("the discussion is there");
    assert_eq!(discussion.target, node);
    let comments: Vec<(CommentAuthor, &str, &str)> = discussion
        .comments
        .iter()
        .map(|c| (c.author, c.session_id.as_str(), c.body.as_str()))
        .collect();
    assert_eq!(
        comments,
        vec![
            (CommentAuthor::Person, "sess-a", "why?"),
            (CommentAuthor::Agent, "sess-b", "because\nof load"),
            (CommentAuthor::Person, "sess-b", "ok"),
        ]
    );
    assert!(discussion.awaits_reply());
    assert_eq!(discussion.started_at, discussion.comments[0].written_at);

    let listed = store.discussions(&BoardId::from("b-1")).await.unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].comments, 3);
    assert_eq!(listed[0].last_author, CommentAuthor::Person);
    assert!(listed[0].awaits_reply());
}

#[tokio::test]
async fn the_discussion_written_in_most_recently_is_listed_first() {
    let store = SqliteStore::open_in_memory().unwrap();
    let edge = CommentTarget::Edge("e-1".into());
    start(
        &store,
        "b-1",
        "t-1",
        edge.clone(),
        CommentAuthor::Agent,
        "a",
    )
    .await;
    start(
        &store,
        "b-1",
        "t-2",
        edge.clone(),
        CommentAuthor::Agent,
        "b",
    )
    .await;
    reply(&store, "b-1", "t-1", CommentAuthor::Person, "c").await;

    let listed = store.discussions(&BoardId::from("b-1")).await.unwrap();
    let ids: Vec<&str> = listed.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, vec!["t-1", "t-2"]);
    assert_eq!(listed[1].target, edge);
    assert!(!listed[1].awaits_reply());
}

#[tokio::test]
async fn a_discussion_of_an_unknown_kind_is_left_out_and_the_others_are_read() {
    let store = SqliteStore::open_in_memory().unwrap();
    for discussion in ["t-1", "t-2"] {
        let target = CommentTarget::Node("n".into());
        start(&store, "b-1", discussion, target, CommentAuthor::Agent, "x").await;
    }
    // As a newer build would write one.
    store
        .conn
        .lock()
        .await
        .execute(
            "UPDATE board_discussion SET target_kind = 'later' WHERE id = 't-2'",
            [],
        )
        .unwrap();

    let board = BoardId::from("b-1");
    let listed = store.discussions(&board).await.unwrap();
    let ids: Vec<&str> = listed.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, vec!["t-1"]);
    let unknown = store
        .discussion(&board, &DiscussionId::from("t-2"))
        .await
        .unwrap();
    assert!(unknown.is_none());
}

#[tokio::test]
async fn discussions_of_one_board_are_not_listed_or_read_for_another() {
    let store = SqliteStore::open_in_memory().unwrap();
    start(
        &store,
        "b-1",
        "t-1",
        CommentTarget::Node("n".into()),
        CommentAuthor::Agent,
        "x",
    )
    .await;

    assert!(store
        .discussions(&BoardId::from("b-2"))
        .await
        .unwrap()
        .is_empty());
    assert!(store
        .discussion(&BoardId::from("b-2"), &DiscussionId::from("t-1"))
        .await
        .unwrap()
        .is_none());
    assert!(
        !reply(&store, "b-2", "t-1", CommentAuthor::Agent, "y").await,
        "a reply through another board finds no discussion"
    );
    assert!(!reply(&store, "b-1", "t-9", CommentAuthor::Agent, "y").await);
}

#[tokio::test]
async fn a_taken_discussion_id_writes_nothing() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    assert!(
        start(
            &store,
            "b-1",
            "t-1",
            node.clone(),
            CommentAuthor::Agent,
            "x"
        )
        .await
    );
    assert!(!start(&store, "b-2", "t-1", node, CommentAuthor::Agent, "y").await);
    let discussion = store
        .discussion(&BoardId::from("b-1"), &DiscussionId::from("t-1"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(discussion.comments.len(), 1);
}

#[tokio::test]
async fn deleting_a_discussion_deletes_its_comments() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(
        &store,
        "b-1",
        "t-1",
        node.clone(),
        CommentAuthor::Agent,
        "x",
    )
    .await;
    reply(&store, "b-1", "t-1", CommentAuthor::Person, "y").await;
    start(&store, "b-1", "t-2", node, CommentAuthor::Agent, "z").await;

    let conn = store.conn.lock().await;
    conn.execute("DELETE FROM board_discussion WHERE id = 't-1'", [])
        .unwrap();
    let left: Vec<String> = conn
        .prepare("SELECT discussion_id FROM board_comment ORDER BY seq")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(left, vec!["t-2".to_owned()]);
}

/// Whether the discussion `discussion` of `b-1` is listed as unread by the
/// person.
async fn unread(store: &SqliteStore, discussion: &str) -> bool {
    store
        .discussions(&BoardId::from("b-1"))
        .await
        .unwrap()
        .into_iter()
        .find(|listed| listed.id.as_str() == discussion)
        .expect("the discussion is listed")
        .unread_by_person
}

async fn mark_read(store: &SqliteStore, board: &str, discussion: &str) -> bool {
    store
        .mark_discussion_read(&BoardId::from(board), &DiscussionId::from(discussion))
        .await
        .unwrap()
}

#[tokio::test]
async fn an_agents_comment_is_unread_until_the_person_marks_the_discussion_read() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(&store, "b-1", "t-1", node, CommentAuthor::Agent, "x").await;
    assert!(unread(&store, "t-1").await);

    assert!(mark_read(&store, "b-1", "t-1").await);
    assert!(!unread(&store, "t-1").await);

    reply(&store, "b-1", "t-1", CommentAuthor::Agent, "y").await;
    assert!(
        unread(&store, "t-1").await,
        "a newer agent's comment is unread"
    );
    assert!(mark_read(&store, "b-1", "t-1").await);
    assert!(!unread(&store, "t-1").await);
}

#[tokio::test]
async fn a_comment_the_person_writes_leaves_the_discussion_read() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(
        &store,
        "b-1",
        "t-1",
        node.clone(),
        CommentAuthor::Person,
        "x",
    )
    .await;
    assert!(
        !unread(&store, "t-1").await,
        "a person's own discussion is read"
    );

    start(&store, "b-1", "t-2", node, CommentAuthor::Agent, "y").await;
    assert!(unread(&store, "t-2").await);
    reply(&store, "b-1", "t-2", CommentAuthor::Person, "z").await;
    assert!(
        !unread(&store, "t-2").await,
        "replying reads what came before"
    );
}

#[tokio::test]
async fn marking_a_discussion_of_another_board_read_writes_nothing() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(&store, "b-1", "t-1", node, CommentAuthor::Agent, "x").await;

    assert!(!mark_read(&store, "b-2", "t-1").await);
    assert!(!mark_read(&store, "b-1", "t-9").await);
    assert!(unread(&store, "t-1").await);
}

/// Whether the discussion `discussion` of `b-1` is resolved, as its listing and
/// its read both say.
async fn resolved(store: &SqliteStore, discussion: &str) -> bool {
    let listed = store
        .discussions(&BoardId::from("b-1"))
        .await
        .unwrap()
        .into_iter()
        .find(|listed| listed.id.as_str() == discussion)
        .expect("the discussion is listed");
    let read = store
        .discussion(&BoardId::from("b-1"), &DiscussionId::from(discussion))
        .await
        .unwrap()
        .expect("the discussion is there");
    assert_eq!(listed.resolved, read.resolved);
    listed.resolved
}

async fn set_resolved(store: &SqliteStore, board: &str, discussion: &str, resolved: bool) -> bool {
    store
        .set_discussion_resolved(
            &BoardId::from(board),
            &DiscussionId::from(discussion),
            resolved,
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn a_discussion_is_resolved_and_reopened_and_no_longer_awaits_a_reply_while_resolved() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(&store, "b-1", "t-1", node, CommentAuthor::Person, "x").await;
    assert!(
        !resolved(&store, "t-1").await,
        "a new discussion is unresolved"
    );

    assert!(set_resolved(&store, "b-1", "t-1", true).await);
    assert!(resolved(&store, "t-1").await);
    let listed = store.discussions(&BoardId::from("b-1")).await.unwrap();
    assert!(
        !listed[0].awaits_reply(),
        "a resolved discussion awaits nothing"
    );
    // Resolving again changes nothing.
    assert!(set_resolved(&store, "b-1", "t-1", true).await);
    assert!(resolved(&store, "t-1").await);

    assert!(set_resolved(&store, "b-1", "t-1", false).await);
    assert!(!resolved(&store, "t-1").await);
    let listed = store.discussions(&BoardId::from("b-1")).await.unwrap();
    assert!(listed[0].awaits_reply());
}

#[tokio::test]
async fn the_agents_comment_reopens_a_resolved_discussion_and_the_persons_does_not() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(&store, "b-1", "t-1", node, CommentAuthor::Person, "x").await;
    set_resolved(&store, "b-1", "t-1", true).await;

    reply(&store, "b-1", "t-1", CommentAuthor::Person, "y").await;
    assert!(resolved(&store, "t-1").await);

    reply(&store, "b-1", "t-1", CommentAuthor::Agent, "z").await;
    assert!(!resolved(&store, "t-1").await);
}

#[tokio::test]
async fn resolving_a_discussion_of_another_board_writes_nothing() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(&store, "b-1", "t-1", node, CommentAuthor::Agent, "x").await;

    assert!(!set_resolved(&store, "b-2", "t-1", true).await);
    assert!(!set_resolved(&store, "b-1", "t-9", true).await);
    assert!(!resolved(&store, "t-1").await);
}
