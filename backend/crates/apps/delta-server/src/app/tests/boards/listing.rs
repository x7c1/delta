//! What the listing of the working directory's boards includes.

use super::*;

#[tokio::test]
async fn the_listing_skips_dependencies_and_hidden_directories_and_reports_broken_boards() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    for dir in ["docs", "node_modules/pkg", ".hidden", "target"] {
        std::fs::create_dir_all(cwd.path().join(dir)).unwrap();
    }
    board_file_at(cwd.path(), "docs/good.board.json", "b-good", "Good");
    board_file_at(
        cwd.path(),
        "node_modules/pkg/dep.board.json",
        "b-dep",
        "Dep",
    );
    board_file_at(
        cwd.path(),
        ".hidden/secret.board.json",
        "b-hidden",
        "Hidden",
    );
    board_file_at(cwd.path(), "target/out.board.json", "b-out", "Out");
    std::fs::write(cwd.path().join("broken.board.json"), "{ not json").unwrap();
    std::fs::write(
        cwd.path().join("newer.board.json"),
        "{\"delta-board\": 2, \"id\": \"b-n\", \"title\": \"N\", \"nodes\": [], \"edges\": []}",
    )
    .unwrap();
    std::fs::write(cwd.path().join("notes.json"), "{}").unwrap();

    let (status, listing) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listing["truncated"], false);
    assert_eq!(
        listing["boards"],
        serde_json::json!([
            {
                "state": "unreadable",
                "path": "broken.board.json",
                "kind": "invalid_json",
                "error": listing["boards"][0]["error"],
            },
            { "state": "readable", "path": "docs/good.board.json", "id": "b-good", "title": "Good" },
            {
                "state": "unreadable",
                "path": "newer.board.json",
                "kind": "unsupported_version",
                "error": listing["boards"][2]["error"],
                "found_version": 2,
            },
        ]),
    );
}
