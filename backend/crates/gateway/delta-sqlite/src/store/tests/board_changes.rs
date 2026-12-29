//! Recorded board changes: what recording keeps, and what a session's read
//! answers and where it leaves the session's cursor.

use delta_model::{BoardId, NodeMention, OpDescription, SessionId};
use delta_usecase::{BoardChangeAuthor, FIRST_READ_BOARD_CHANGES, KEPT_BOARD_CHANGES};

use super::super::SqliteStore;
use super::new_session_with;

/// The addition of a node labelled `label`, standing for any operation.
fn added(label: &str) -> OpDescription {
    OpDescription::NodeAdded {
        node: NodeMention {
            id: "n".into(),
            label: label.to_owned(),
        },
        note: None,
        lane: None,
        group: None,
    }
}

fn label_of(op: &OpDescription) -> &str {
    match op {
        OpDescription::NodeAdded { node, .. } => &node.label,
        other => panic!("expected an added node, got {other:?}"),
    }
}

/// A store with sessions `sess-a` and `sess-b`.
async fn store() -> SqliteStore {
    let store = SqliteStore::open_in_memory().unwrap();
    for id in ["sess-a", "sess-b"] {
        store.register_session(new_session_with(id)).await.unwrap();
    }
    store
}

async fn record(store: &SqliteStore, board: &str, author: BoardChangeAuthor, labels: &[&str]) {
    let ops: Vec<OpDescription> = labels.iter().map(|label| added(label)).collect();
    store
        .record_board_changes(
            &BoardId::from(board),
            &SessionId::from("sess-a"),
            author,
            &ops,
        )
        .await
        .unwrap();
}

async fn read(store: &SqliteStore, session: &str, board: &str, all: bool) -> (Vec<String>, bool) {
    let read = store
        .read_board_changes(&SessionId::from(session), &BoardId::from(board), all)
        .await
        .unwrap();
    let labels = read
        .changes
        .iter()
        .map(|change| label_of(&change.op).to_owned())
        .collect();
    (labels, read.truncated)
}

async fn unread(store: &SqliteStore, session: &str, board: &str) -> u64 {
    store
        .unread_board_changes(&SessionId::from(session), &BoardId::from(board))
        .await
        .unwrap()
}

#[tokio::test]
async fn recording_keeps_at_most_the_newest_operations_of_a_board() {
    let store = store().await;
    record(&store, "b-2", BoardChangeAuthor::Person, &["other"]).await;
    let labels: Vec<String> = (0..KEPT_BOARD_CHANGES + 5)
        .map(|i| format!("op {i}"))
        .collect();
    for batch in labels.chunks(300) {
        let batch: Vec<&str> = batch.iter().map(String::as_str).collect();
        record(&store, "b-1", BoardChangeAuthor::Person, &batch).await;
    }

    let rows = |board: &'static str| {
        let store = &store;
        async move {
            store
                .conn
                .lock()
                .await
                .query_row(
                    "SELECT COUNT(*) FROM board_change WHERE board_id = ?1",
                    [board],
                    |row| row.get::<_, i64>(0),
                )
                .unwrap()
        }
    };
    assert_eq!(rows("b-1").await, KEPT_BOARD_CHANGES as i64);
    // The five oldest went; the oldest kept is the sixth recorded.
    let oldest: String = store
        .conn
        .lock()
        .await
        .query_row(
            "SELECT json_extract(op, '$.node.label') FROM board_change
             WHERE board_id = 'b-1' ORDER BY seq LIMIT 1",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(oldest, "op 5");
    // Another board's history is left alone.
    assert_eq!(rows("b-2").await, 1);
}

#[tokio::test]
async fn a_read_answers_a_persons_operations_after_the_cursor_and_moves_it() {
    let store = store().await;
    record(&store, "b-1", BoardChangeAuthor::Person, &["p1", "p2"]).await;
    record(&store, "b-1", BoardChangeAuthor::Agent, &["a1"]).await;
    record(&store, "b-2", BoardChangeAuthor::Person, &["elsewhere"]).await;
    assert_eq!(unread(&store, "sess-a", "b-1").await, 2);
    // Counting leaves the cursor where it is.
    assert_eq!(unread(&store, "sess-a", "b-1").await, 2);

    assert_eq!(
        read(&store, "sess-a", "b-1", false).await,
        (vec!["p1".to_owned(), "p2".to_owned()], false)
    );
    assert_eq!(unread(&store, "sess-a", "b-1").await, 0);
    assert_eq!(read(&store, "sess-a", "b-1", false).await, (vec![], false));

    // The agent's own operation moved the cursor too, and is not counted.
    record(&store, "b-1", BoardChangeAuthor::Agent, &["a2"]).await;
    record(&store, "b-1", BoardChangeAuthor::Person, &["p3"]).await;
    assert_eq!(unread(&store, "sess-a", "b-1").await, 1);
    assert_eq!(
        read(&store, "sess-a", "b-1", true).await,
        (vec!["a2".to_owned(), "p3".to_owned()], false)
    );

    // Another session's cursor has not moved.
    assert_eq!(unread(&store, "sess-b", "b-1").await, 3);
    assert_eq!(
        read(&store, "sess-b", "b-1", false).await.0,
        vec!["p1", "p2", "p3"]
    );
}

#[tokio::test]
async fn a_first_read_answers_only_the_newest_operations() {
    let store = store().await;
    let labels: Vec<String> = (0..FIRST_READ_BOARD_CHANGES + 3)
        .map(|i| format!("op {i}"))
        .collect();
    let batch: Vec<&str> = labels.iter().map(String::as_str).collect();
    record(&store, "b-1", BoardChangeAuthor::Person, &batch).await;

    let (first, truncated) = read(&store, "sess-a", "b-1", false).await;
    assert!(truncated);
    assert_eq!(first.len(), FIRST_READ_BOARD_CHANGES);
    assert_eq!(first[0], "op 3");
    assert_eq!(
        first.last().unwrap(),
        &format!("op {}", FIRST_READ_BOARD_CHANGES + 2)
    );

    // A later read is not capped.
    let more: Vec<&str> = labels.iter().map(String::as_str).collect();
    record(&store, "b-1", BoardChangeAuthor::Person, &more).await;
    let (later, truncated) = read(&store, "sess-a", "b-1", false).await;
    assert!(!truncated);
    assert_eq!(later.len(), FIRST_READ_BOARD_CHANGES + 3);
}

#[tokio::test]
async fn the_unread_count_stops_one_past_what_a_first_read_answers() {
    let store = store().await;
    let labels: Vec<String> = (0..FIRST_READ_BOARD_CHANGES + 5)
        .map(|i| format!("op {i}"))
        .collect();
    let batch: Vec<&str> = labels.iter().map(String::as_str).collect();
    record(&store, "b-1", BoardChangeAuthor::Person, &batch).await;
    assert_eq!(
        unread(&store, "sess-a", "b-1").await,
        FIRST_READ_BOARD_CHANGES as u64 + 1
    );

    // Fewer than that are counted exactly.
    let fewer = &batch[..FIRST_READ_BOARD_CHANGES - 1];
    record(&store, "b-2", BoardChangeAuthor::Person, fewer).await;
    assert_eq!(
        unread(&store, "sess-a", "b-2").await,
        FIRST_READ_BOARD_CHANGES as u64 - 1
    );
}

#[tokio::test]
async fn a_read_of_a_board_with_no_history_answers_nothing() {
    let store = store().await;
    assert_eq!(read(&store, "sess-a", "b-1", true).await, (vec![], false));
    assert_eq!(unread(&store, "sess-a", "b-1").await, 0);
}

#[tokio::test]
async fn a_recorded_operation_reads_back_with_its_author_and_session() {
    let store = store().await;
    record(&store, "b-1", BoardChangeAuthor::Agent, &["a1"]).await;
    let read = store
        .read_board_changes(&SessionId::from("sess-b"), &BoardId::from("b-1"), true)
        .await
        .unwrap();
    assert_eq!(read.changes.len(), 1);
    let change = &read.changes[0];
    assert_eq!(change.author, BoardChangeAuthor::Agent);
    assert_eq!(change.session_id, SessionId::from("sess-a"));
    assert_eq!(change.op, added("a1"));
    assert!(!change.recorded_at.is_empty());
}
