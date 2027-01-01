//! `GET /api/storage/delta-clones`: the sessions that keep one of Delta's
//! clones, named open or closed as the session list has them.

use axum::http::StatusCode;
use serde_json::json;

use crate::support::{build_app_with_home, get, post_json};

/// A clone one open and one closed session work in lists both, each marked as
/// the session list marks it, and is kept as in use.
#[tokio::test]
async fn a_clone_names_its_open_and_closed_sessions() {
    let home = tempfile::tempdir().unwrap();
    let clone_dir = home.path().join("repos/x7c1/delta");
    std::fs::create_dir_all(clone_dir.join(".git")).unwrap();
    let clone = std::fs::canonicalize(&clone_dir)
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let (app, _tmux, transcript_path, _state) = build_app_with_home(home.path().to_str().unwrap());
    let transcript = transcript_path.to_str().unwrap().to_owned();

    // Both register through their first hook and finish that turn: closed.
    for id in ["sess-open", "sess-closed"] {
        let (status, _) = post_json(
            &app,
            "/hooks/user-prompt-submit",
            json!({
                "prompt": "hello",
                "session_id": id,
                "transcript_path": transcript,
                "cwd": clone,
            }),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) = post_json(&app, "/hooks/stop", json!({ "session_id": id })).await;
        assert_eq!(status, StatusCode::OK);
    }
    // A send resumes one of them, which binds a live pane: it is open.
    let (_, sessions) = get(&app, "/api/sessions").await;
    let open = sessions["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["session"]["id"] == "sess-open")
        .unwrap()
        .clone();
    let (status, _) = post_json(
        &app,
        "/api/sends",
        json!({ "thread_id": open["main_thread_id"], "text": "still there?" }),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, body) = get(&app, "/api/storage/delta-clones").await;

    assert_eq!(status, StatusCode::OK);
    let clones = body["clones"].as_array().unwrap();
    assert_eq!(clones.len(), 1, "{body}");
    assert_eq!(clones[0]["path"], clone);
    assert_eq!(
        clones[0]["removal_blocked_reason"],
        "in_use_by_another_session"
    );
    let mut listed: Vec<(String, String)> = clones[0]["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|session| {
            (
                session["id"].as_str().unwrap().to_owned(),
                session["state"].as_str().unwrap().to_owned(),
            )
        })
        .collect();
    listed.sort();
    assert_eq!(
        listed,
        vec![
            ("sess-closed".to_owned(), "closed".to_owned()),
            ("sess-open".to_owned(), "open".to_owned()),
        ]
    );

    let _ = std::fs::remove_file(&transcript_path);
}
