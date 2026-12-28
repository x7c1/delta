//! `POST /api/storage/erase`: erasing everything, stopping the server, and
//! the server deleting its data directory once the store is closed.

use std::path::Path;

use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::*;
use crate::serve::{self, ServerStopped};
use axum::http::StatusCode;

/// What a running server leaves in its data directory besides the database,
/// which the store itself creates.
const PLANTED: [&str; 5] = [
    "sessions/tok/notes.txt",
    "settings/7878.json",
    "tmux.conf",
    "delta.db.bak-v2",
    "delta-hook-state.json",
];

/// A state over a data directory and a worktree base of its own under `root`,
/// on a tmux socket no other test or server uses, with [`PLANTED`] in its data
/// directory.
async fn erasable_state(root: &Path) -> AppState {
    erasable_state_with(root, &root.join("home"), &root.join("worktrees")).await
}

/// [`erasable_state`] with Delta's home at `home` and the worktree base at
/// `worktree_base`.
async fn erasable_state_with(root: &Path, home: &Path, worktree_base: &Path) -> AppState {
    let data_dir = root.join("data");
    let socket = format!("delta-test-erase-{}", uuid::Uuid::new_v4().simple());
    let config = Config {
        data_dir: data_dir.to_string_lossy().into_owned(),
        home: home.to_string_lossy().into_owned(),
        worktree_base: worktree_base.to_string_lossy().into_owned(),
        tmux_socket: socket,
        ..test_config()
    };
    config
        .data_layout()
        .create_dirs(delta_bootstrap::DataDirOrigin::Explicit)
        .unwrap();
    let state = AppState::build(&config).await.unwrap();
    for name in PLANTED {
        let path = data_dir.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"x").unwrap();
    }
    assert!(data_dir.join("delta.db").exists(), "the store is open");
    state
}

/// Send one bodiless `POST` over a real connection and read the status and
/// the JSON body.
async fn post(port: u16, path: &str) -> (u16, serde_json::Value) {
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: {}\r\n\
         Content-Length: 0\r\nConnection: close\r\n\r\n",
        bearer()
    );
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    let status = response[9..12].parse().unwrap();
    let (_, body) = response.split_once("\r\n\r\n").unwrap();
    (status, serde_json::from_str(body).unwrap())
}

/// The erase answers with its report and stops the server, which then — with
/// the store closed — deletes the data directory, planted files, database and
/// all, and `serve` returns why it stopped.
#[tokio::test]
async fn erasing_answers_with_the_report_then_stops_and_deletes_the_data_directory() {
    let root = tempfile::tempdir().unwrap();
    let state = erasable_state(root.path()).await;
    let data_dir = root.path().join("data");
    let listener = serve::bind_loopback(0).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = tokio::spawn(serve::serve(state, listener));

    let (status, body) = post(port, "/api/storage/erase").await;

    assert_eq!(status, 200, "{body}");
    assert_eq!(
        body,
        serde_json::json!({
            "removed": {
                "sessions": 0,
                "worktrees": [],
                "branches": [],
                "clones": [],
                "data_dir": data_dir.to_string_lossy(),
            },
            "kept": [],
        })
    );
    let stopped = tokio::time::timeout(std::time::Duration::from_secs(20), server)
        .await
        .expect("the server stops")
        .unwrap()
        .unwrap();
    assert!(matches!(stopped, ServerStopped::Erased(_)), "{stopped:?}");
    assert!(!data_dir.exists(), "the data directory is gone");
    assert!(root.path().exists(), "nothing above it is touched");
}

/// A second erase while the first runs — or after it, while the server stops —
/// is refused with its code, and does nothing.
#[tokio::test]
async fn a_second_erase_is_a_conflict() {
    let root = tempfile::tempdir().unwrap();
    let state = erasable_state(root.path()).await;

    let (first, second) = tokio::join!(
        request_json(&state, "POST", "/api/storage/erase", None),
        request_json(&state, "POST", "/api/storage/erase", None),
    );

    let mut statuses = [first.0, second.0];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::OK, StatusCode::CONFLICT]);
    let refused = if first.0 == StatusCode::CONFLICT {
        first.1
    } else {
        second.1
    };
    assert_eq!(refused["code"], "erase_in_progress");
}

/// Erase everything through the route, which must succeed.
async fn erase(state: &AppState) {
    let (status, body) = request_json(state, "POST", "/api/storage/erase", None).await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

/// Delta's home goes with the emptied worktree base when the base is the
/// default one under it.
#[tokio::test]
async fn erasing_removes_an_emptied_home_holding_the_worktree_base() {
    let root = tempfile::tempdir().unwrap();
    let home = root.path().join("home");
    std::fs::create_dir_all(home.join("worktrees")).unwrap();
    let state = erasable_state_with(root.path(), &home, &home.join("worktrees")).await;

    erase(&state).await;

    assert!(!home.exists(), "the empty home is gone");
}

/// Run `git <args>` in `dir`, which must succeed.
fn git(dir: &Path, args: &[&str]) {
    let output = std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
}

/// Make a repository with nothing in it at `<home>/repos/<owner>/<repo>`: a
/// clone that holds no work.
fn empty_clone(home: &Path, owner: &str, repo: &str) -> std::path::PathBuf {
    let path = home.join("repos").join(owner).join(repo);
    std::fs::create_dir_all(&path).unwrap();
    git(&path, &["init", "-q"]);
    path
}

/// A clone of Delta's that holds no work goes with everything else, its owner
/// directory and `repos/` with it, so the emptied home goes too.
#[tokio::test]
async fn erasing_removes_deltas_clones_that_hold_no_work_and_then_the_home() {
    let root = tempfile::tempdir().unwrap();
    let home = root.path().join("home");
    std::fs::create_dir_all(home.join("worktrees")).unwrap();
    let clone = empty_clone(&home, "x7c1", "delta");
    let state = erasable_state_with(root.path(), &home, &home.join("worktrees")).await;

    let (status, body) = request_json(&state, "POST", "/api/storage/erase", None).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    let resolved = std::fs::canonicalize(root.path())
        .unwrap()
        .join("home/repos/x7c1/delta");
    assert_eq!(
        body["removed"]["clones"],
        serde_json::json!([resolved.to_string_lossy()])
    );
    assert!(!clone.exists(), "the clone is gone");
    assert!(!home.exists(), "the emptied home is gone");
}

/// A home still holding a clone of Delta's that holds work stays, with the
/// clone, which is reported as kept.
#[tokio::test]
async fn erasing_keeps_a_home_that_still_holds_a_clone_with_work() {
    let root = tempfile::tempdir().unwrap();
    let home = root.path().join("home");
    std::fs::create_dir_all(home.join("worktrees")).unwrap();
    let clone = empty_clone(&home, "x7c1", "delta");
    std::fs::write(clone.join("notes.txt"), "work").unwrap();
    let state = erasable_state_with(root.path(), &home, &home.join("worktrees")).await;

    let (status, body) = request_json(&state, "POST", "/api/storage/erase", None).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["kept"][0]["kind"], "clone", "{body}");
    assert_eq!(body["kept"][0]["reason"], "dirty", "{body}");
    assert!(!home.join("worktrees").exists(), "the empty base is gone");
    assert!(clone.join("notes.txt").exists(), "the clone stays");
}

/// With the worktree base moved elsewhere, the home is not its parent, so
/// erasing leaves it alone even when it is empty.
#[tokio::test]
async fn erasing_keeps_the_home_when_the_worktree_base_is_elsewhere() {
    let root = tempfile::tempdir().unwrap();
    let home = root.path().join("home");
    let base = root.path().join("elsewhere/worktrees");
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&base).unwrap();
    let state = erasable_state_with(root.path(), &home, &base).await;

    erase(&state).await;

    assert!(!base.exists(), "the empty base is gone");
    assert!(
        home.exists(),
        "the home is not the base's parent, so it stays"
    );
}
