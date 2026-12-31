//! Comment threads on boards: what starting one and replying writes, what a
//! listing and a read answer, what the person has read, and what deleting a
//! thread takes with it.

use delta_model::{BoardId, CommentAuthor, CommentBody, CommentTarget, CommentThreadId, SessionId};
use delta_usecase::NewComment;

use super::super::SqliteStore;

fn body(text: &str) -> CommentBody {
    CommentBody::parse(text.to_owned()).unwrap()
}

/// Start the thread `thread` on `target` of `board` with `text` by `author`.
async fn start(
    store: &SqliteStore,
    board: &str,
    thread: &str,
    target: CommentTarget,
    author: CommentAuthor,
    text: &str,
) -> bool {
    store
        .start_comment_thread(
            &BoardId::from(board),
            &CommentThreadId::from(thread),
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
    thread: &str,
    author: CommentAuthor,
    text: &str,
) -> bool {
    store
        .add_comment(
            &BoardId::from(board),
            &CommentThreadId::from(thread),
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
async fn a_thread_and_its_comments_are_read_back_in_order() {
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

    let thread = store
        .comment_thread(&BoardId::from("b-1"), &CommentThreadId::from("t-1"))
        .await
        .unwrap()
        .expect("the thread is there");
    assert_eq!(thread.target, node);
    let comments: Vec<(CommentAuthor, &str, &str)> = thread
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
    assert!(thread.awaits_reply());
    assert_eq!(thread.started_at, thread.comments[0].written_at);

    let listed = store.comment_threads(&BoardId::from("b-1")).await.unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].comments, 3);
    assert_eq!(listed[0].last_author, CommentAuthor::Person);
    assert!(listed[0].awaits_reply());
}

#[tokio::test]
async fn the_thread_written_in_most_recently_is_listed_first() {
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

    let listed = store.comment_threads(&BoardId::from("b-1")).await.unwrap();
    let ids: Vec<&str> = listed.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, vec!["t-1", "t-2"]);
    assert_eq!(listed[1].target, edge);
    assert!(!listed[1].awaits_reply());
}

#[tokio::test]
async fn a_thread_of_an_unknown_kind_is_left_out_and_the_others_are_read() {
    let store = SqliteStore::open_in_memory().unwrap();
    for thread in ["t-1", "t-2"] {
        let target = CommentTarget::Node("n".into());
        start(&store, "b-1", thread, target, CommentAuthor::Agent, "x").await;
    }
    // As a newer build would write one.
    store
        .conn
        .lock()
        .await
        .execute(
            "UPDATE board_thread SET target_kind = 'later' WHERE id = 't-2'",
            [],
        )
        .unwrap();

    let board = BoardId::from("b-1");
    let listed = store.comment_threads(&board).await.unwrap();
    let ids: Vec<&str> = listed.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(ids, vec!["t-1"]);
    let unknown = store
        .comment_thread(&board, &CommentThreadId::from("t-2"))
        .await
        .unwrap();
    assert!(unknown.is_none());
}

#[tokio::test]
async fn threads_of_one_board_are_not_listed_or_read_for_another() {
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
        .comment_threads(&BoardId::from("b-2"))
        .await
        .unwrap()
        .is_empty());
    assert!(store
        .comment_thread(&BoardId::from("b-2"), &CommentThreadId::from("t-1"))
        .await
        .unwrap()
        .is_none());
    assert!(
        !reply(&store, "b-2", "t-1", CommentAuthor::Agent, "y").await,
        "a reply through another board finds no thread"
    );
    assert!(!reply(&store, "b-1", "t-9", CommentAuthor::Agent, "y").await);
}

#[tokio::test]
async fn a_taken_thread_id_writes_nothing() {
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
    let thread = store
        .comment_thread(&BoardId::from("b-1"), &CommentThreadId::from("t-1"))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(thread.comments.len(), 1);
}

#[tokio::test]
async fn deleting_a_thread_deletes_its_comments() {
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
    conn.execute("DELETE FROM board_thread WHERE id = 't-1'", [])
        .unwrap();
    let left: Vec<String> = conn
        .prepare("SELECT thread_id FROM board_comment ORDER BY seq")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(left, vec!["t-2".to_owned()]);
}

/// Whether the thread `thread` of `b-1` is listed as unread by the person.
async fn unread(store: &SqliteStore, thread: &str) -> bool {
    store
        .comment_threads(&BoardId::from("b-1"))
        .await
        .unwrap()
        .into_iter()
        .find(|listed| listed.id.as_str() == thread)
        .expect("the thread is listed")
        .unread_by_person
}

async fn mark_read(store: &SqliteStore, board: &str, thread: &str) -> bool {
    store
        .mark_comment_thread_read(&BoardId::from(board), &CommentThreadId::from(thread))
        .await
        .unwrap()
}

#[tokio::test]
async fn an_agents_comment_is_unread_until_the_person_marks_the_thread_read() {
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
async fn a_comment_the_person_writes_leaves_the_thread_read() {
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
        "a person's own thread is read"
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
async fn marking_a_thread_of_another_board_read_writes_nothing() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(&store, "b-1", "t-1", node, CommentAuthor::Agent, "x").await;

    assert!(!mark_read(&store, "b-2", "t-1").await);
    assert!(!mark_read(&store, "b-1", "t-9").await);
    assert!(unread(&store, "t-1").await);
}

/// Whether the thread `thread` of `b-1` is resolved, as its listing and its
/// read both say.
async fn resolved(store: &SqliteStore, thread: &str) -> bool {
    let listed = store
        .comment_threads(&BoardId::from("b-1"))
        .await
        .unwrap()
        .into_iter()
        .find(|listed| listed.id.as_str() == thread)
        .expect("the thread is listed");
    let read = store
        .comment_thread(&BoardId::from("b-1"), &CommentThreadId::from(thread))
        .await
        .unwrap()
        .expect("the thread is there");
    assert_eq!(listed.resolved, read.resolved);
    listed.resolved
}

async fn set_resolved(store: &SqliteStore, board: &str, thread: &str, resolved: bool) -> bool {
    store
        .set_comment_thread_resolved(
            &BoardId::from(board),
            &CommentThreadId::from(thread),
            resolved,
        )
        .await
        .unwrap()
}

#[tokio::test]
async fn a_thread_is_resolved_and_reopened_and_no_longer_awaits_a_reply_while_resolved() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(&store, "b-1", "t-1", node, CommentAuthor::Person, "x").await;
    assert!(!resolved(&store, "t-1").await, "a new thread is unresolved");

    assert!(set_resolved(&store, "b-1", "t-1", true).await);
    assert!(resolved(&store, "t-1").await);
    let listed = store.comment_threads(&BoardId::from("b-1")).await.unwrap();
    assert!(
        !listed[0].awaits_reply(),
        "a resolved thread awaits nothing"
    );
    // Resolving again changes nothing.
    assert!(set_resolved(&store, "b-1", "t-1", true).await);
    assert!(resolved(&store, "t-1").await);

    assert!(set_resolved(&store, "b-1", "t-1", false).await);
    assert!(!resolved(&store, "t-1").await);
    let listed = store.comment_threads(&BoardId::from("b-1")).await.unwrap();
    assert!(listed[0].awaits_reply());
}

#[tokio::test]
async fn the_agents_comment_reopens_a_resolved_thread_and_the_persons_does_not() {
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
async fn resolving_a_thread_of_another_board_writes_nothing() {
    let store = SqliteStore::open_in_memory().unwrap();
    let node = CommentTarget::Node("n".into());
    start(&store, "b-1", "t-1", node, CommentAuthor::Agent, "x").await;

    assert!(!set_resolved(&store, "b-2", "t-1", true).await);
    assert!(!set_resolved(&store, "b-1", "t-9", true).await);
    assert!(!resolved(&store, "t-1").await);
}
