//! What the listing of the working directory's boards includes.

use super::*;
use delta_usecase::CreatedBoardStore;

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

/// The working directory's key in the record of the boards Delta created:
/// its canonical path, as the board API resolves it.
fn workdir_key(cwd: &Path) -> String {
    std::fs::canonicalize(cwd)
        .unwrap()
        .to_str()
        .unwrap()
        .to_owned()
}

async fn create(state: &AppState, token: &str, path: &str, title: &str) {
    let (status, created) = board(
        state,
        token,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": path, "title": title })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
}

#[tokio::test]
async fn a_board_delta_created_in_a_hidden_directory_is_listed_among_the_walked_ones() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    for dir in ["docs", ".tmp", ".other"] {
        std::fs::create_dir(cwd.path().join(dir)).unwrap();
    }
    board_file_at(cwd.path(), "a.board.json", "b-a", "A");
    board_file_at(cwd.path(), "docs/z.board.json", "b-z", "Z");
    // A board Delta did not create stays unlisted in a hidden directory.
    board_file_at(cwd.path(), ".other/x.board.json", "b-x", "X");

    create(&state, &token, ".tmp/plan.board.json", "Plan").await;

    let (status, listing) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        listed_paths(&listing),
        [".tmp/plan.board.json", "a.board.json", "docs/z.board.json"]
    );
    assert_eq!(listing["truncated"], false);
    let plan = &listing["boards"][0];
    assert_eq!(plan["state"], "readable");
    assert_eq!(plan["title"], "Plan");
    assert!(plan["id"].as_str().unwrap().starts_with("b-"));

    let (status, browsers) = send(
        &state,
        Some(&bearer()),
        "GET",
        "/api/sessions/sess-a/boards",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(browsers, listing, "the same listing as the agent's");
}

#[tokio::test]
async fn a_board_delta_created_where_the_walk_reaches_is_listed_once() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    std::fs::create_dir(cwd.path().join("docs")).unwrap();

    create(&state, &token, "docs/plan.board.json", "Plan").await;

    let (status, listing) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed_paths(&listing), ["docs/plan.board.json"]);
    // It is recorded all the same; the walk's entry is the one listed.
    let recorded = state
        .interactor()
        .store()
        .created_boards(&workdir_key(cwd.path()))
        .await
        .unwrap();
    assert_eq!(recorded, ["docs/plan.board.json"]);
}

#[tokio::test]
async fn a_created_board_whose_file_is_gone_is_left_out_and_forgotten() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    std::fs::create_dir(cwd.path().join(".tmp")).unwrap();
    create(&state, &token, ".tmp/gone.board.json", "Gone").await;
    create(&state, &token, ".tmp/dir.board.json", "Dir").await;
    create(&state, &token, ".tmp/kept.board.json", "Kept").await;

    std::fs::remove_file(cwd.path().join(".tmp/gone.board.json")).unwrap();
    // No longer a regular file: a directory in its place.
    std::fs::remove_file(cwd.path().join(".tmp/dir.board.json")).unwrap();
    std::fs::create_dir(cwd.path().join(".tmp/dir.board.json")).unwrap();

    let (status, listing) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed_paths(&listing), [".tmp/kept.board.json"]);
    let recorded = state
        .interactor()
        .store()
        .created_boards(&workdir_key(cwd.path()))
        .await
        .unwrap();
    assert_eq!(recorded, [".tmp/kept.board.json"]);
}

#[cfg(unix)]
#[tokio::test]
async fn a_created_board_replaced_by_a_symbolic_link_is_left_out_and_forgotten() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    std::fs::create_dir(cwd.path().join(".tmp")).unwrap();
    create(&state, &token, ".tmp/plan.board.json", "Plan").await;
    board_file_at(cwd.path(), "elsewhere.board.json", "b-e", "Elsewhere");

    let file = cwd.path().join(".tmp/plan.board.json");
    std::fs::remove_file(&file).unwrap();
    std::os::unix::fs::symlink(cwd.path().join("elsewhere.board.json"), &file).unwrap();

    let (status, listing) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed_paths(&listing), ["elsewhere.board.json"]);
    assert!(state
        .interactor()
        .store()
        .created_boards(&workdir_key(cwd.path()))
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn a_listing_truncated_by_the_walk_still_adds_the_created_boards() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    let token = session_in(&state, "sess-a", cwd.path()).await;
    std::fs::create_dir(cwd.path().join(".tmp")).unwrap();
    create(&state, &token, ".tmp/plan.board.json", "Plan").await;
    for i in 0..10_000 {
        std::fs::write(cwd.path().join(format!("f{i}.txt")), "").unwrap();
    }

    let (status, listing) = board(&state, &token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listing["truncated"], true);
    assert_eq!(listed_paths(&listing), [".tmp/plan.board.json"]);
}
