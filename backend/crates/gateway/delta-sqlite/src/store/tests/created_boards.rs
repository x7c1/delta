//! The boards Delta created: record, list by working directory, forget.

use super::super::SqliteStore;

#[tokio::test]
async fn a_board_recorded_twice_is_listed_once() {
    let store = SqliteStore::open_in_memory().unwrap();

    store
        .record_created_board("/work", ".tmp/plan.board.json")
        .await
        .unwrap();
    store
        .record_created_board("/work", ".tmp/plan.board.json")
        .await
        .unwrap();

    assert_eq!(
        store.created_boards("/work").await.unwrap(),
        vec![".tmp/plan.board.json".to_owned()]
    );
}

#[tokio::test]
async fn boards_are_listed_by_working_directory_sorted_by_path() {
    let store = SqliteStore::open_in_memory().unwrap();
    for (workdir, path) in [
        ("/work", "z.board.json"),
        ("/other", "o.board.json"),
        ("/work", ".tmp/a.board.json"),
    ] {
        store.record_created_board(workdir, path).await.unwrap();
    }

    assert_eq!(
        store.created_boards("/work").await.unwrap(),
        vec![".tmp/a.board.json".to_owned(), "z.board.json".to_owned()]
    );
    assert!(store.created_boards("/none").await.unwrap().is_empty());
}

#[tokio::test]
async fn a_forgotten_board_is_no_longer_listed() {
    let store = SqliteStore::open_in_memory().unwrap();
    store
        .record_created_board("/work", ".tmp/a.board.json")
        .await
        .unwrap();
    store
        .record_created_board("/other", ".tmp/a.board.json")
        .await
        .unwrap();

    store
        .forget_created_board("/work", ".tmp/a.board.json")
        .await
        .unwrap();
    // Forgetting a board not recorded is not an error.
    store
        .forget_created_board("/work", ".tmp/a.board.json")
        .await
        .unwrap();

    assert!(store.created_boards("/work").await.unwrap().is_empty());
    assert_eq!(
        store.created_boards("/other").await.unwrap(),
        vec![".tmp/a.board.json".to_owned()]
    );
}

#[tokio::test]
async fn an_empty_working_directory_or_path_is_refused_by_the_table() {
    let store = SqliteStore::open_in_memory().unwrap();
    assert!(store
        .record_created_board("", "a.board.json")
        .await
        .is_err());
    assert!(store.record_created_board("/work", "").await.is_err());
}
