//! Kept board layouts: put, replace and get by board id.

use delta_model::BoardId;

use super::super::SqliteStore;

#[tokio::test]
async fn a_board_layout_is_put_replaced_and_read_by_board_id() {
    let store = SqliteStore::open_in_memory().unwrap();
    let board = BoardId::from("b-1");

    store
        .put_board_layout(&board, "elk-layered/1", r#"{"nodes":{"n-1":[0,0]}}"#)
        .await
        .unwrap();
    let first = store.board_layout(&board).await.unwrap().unwrap();
    assert_eq!(first.engine, "elk-layered/1");
    assert_eq!(first.layout, r#"{"nodes":{"n-1":[0,0]}}"#);
    assert!(!first.updated_at.is_empty());

    // A second save replaces the row rather than adding one.
    store
        .put_board_layout(&board, "elk-layered/2", r#"{"nodes":{}}"#)
        .await
        .unwrap();
    let second = store.board_layout(&board).await.unwrap().unwrap();
    assert_eq!(second.engine, "elk-layered/2");
    assert_eq!(second.layout, r#"{"nodes":{}}"#);
    let rows: i64 = store
        .conn
        .lock()
        .await
        .query_row("SELECT COUNT(*) FROM board_layout", [], |row| row.get(0))
        .unwrap();
    assert_eq!(rows, 1);
}

#[tokio::test]
async fn an_unknown_board_has_no_layout() {
    let store = SqliteStore::open_in_memory().unwrap();
    store
        .put_board_layout(&BoardId::from("b-1"), "elk-layered/1", "{}")
        .await
        .unwrap();

    assert!(store
        .board_layout(&BoardId::from("b-2"))
        .await
        .unwrap()
        .is_none());
}

/// The table holds only JSON objects, whatever a caller hands it.
#[tokio::test]
async fn a_layout_that_is_not_a_json_object_is_refused_by_the_table() {
    let store = SqliteStore::open_in_memory().unwrap();
    for layout in ["[]", "1", "not json"] {
        assert!(
            store
                .put_board_layout(&BoardId::from("b-1"), "elk-layered/1", layout)
                .await
                .is_err(),
            "{layout:?} should be refused"
        );
    }
}
