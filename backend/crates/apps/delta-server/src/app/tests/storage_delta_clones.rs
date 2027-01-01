//! The clone routes of Settings → Storage: `GET` and
//! `DELETE /api/storage/delta-clones` and `GET /api/storage/delta-clones/sizes`,
//! against real clones in Delta's home.

use std::path::Path;
use std::process::Command;

use super::*;
use axum::http::StatusCode;

/// Run `git -C <dir> <args>`, asserting success.
fn git(dir: &Path, args: &[&str]) {
    let output = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .output()
        .expect("git available");
    assert!(
        output.status.success(),
        "git {args:?} failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
}

/// A state whose Delta home holds two clones of one pushed repository:
/// `x7c1/clean`, which holds no work but an ignored build directory, and
/// `x7c1/dirty`, with an untracked file. Beside them, `x7c1/linked` is a
/// symlink to a clone of the user's outside the home. Returns the state, the
/// home's resolved `repos/`, the user's clone, and the temp dirs to keep
/// alive.
async fn state_with_clones() -> (AppState, String, String, [tempfile::TempDir; 2]) {
    let (remote, user) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let seed = remote.path().join("seed");
    let bare = remote.path().join("bare.git");
    std::fs::create_dir(&seed).unwrap();
    for args in [
        &["init", "-q", "-b", "main"][..],
        &["config", "user.email", "test@example.com"],
        &["config", "user.name", "Test"],
        &["commit", "-q", "--allow-empty", "-m", "initial"],
    ] {
        git(&seed, args);
    }
    git(
        remote.path(),
        &["init", "-q", "--bare", "-b", "main", bare.to_str().unwrap()],
    );
    git(&seed, &["push", "-q", bare.to_str().unwrap(), "main"]);

    let config = test_config();
    let owner = Path::new(&config.home).join("repos").join("x7c1");
    std::fs::create_dir_all(&owner).unwrap();
    for name in ["clean", "dirty"] {
        git(
            &owner,
            &[
                "clone",
                "-q",
                bare.to_str().unwrap(),
                owner.join(name).to_str().unwrap(),
            ],
        );
    }
    std::fs::write(owner.join("clean/.git/info/exclude"), "target/\n").unwrap();
    std::fs::create_dir(owner.join("clean/target")).unwrap();
    std::fs::write(owner.join("clean/target/out.bin"), [0u8; 100]).unwrap();
    std::fs::write(owner.join("dirty/notes.txt"), "work").unwrap();

    let user_clone = user.path().join("mine");
    git(
        user.path(),
        &[
            "clone",
            "-q",
            bare.to_str().unwrap(),
            user_clone.to_str().unwrap(),
        ],
    );
    std::os::unix::fs::symlink(&user_clone, owner.join("linked")).unwrap();

    let repos = std::fs::canonicalize(owner.parent().unwrap())
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let state = AppState::build(&config).await.unwrap();
    (
        state,
        repos,
        user_clone.to_string_lossy().into_owned(),
        [remote, user],
    )
}

#[tokio::test]
async fn the_list_names_each_clone_and_why_it_cannot_be_removed() {
    let (state, repos, _user, _dirs) = state_with_clones().await;

    let (status, body) = request_json(&state, "GET", "/api/storage/delta-clones", None).await;

    assert_eq!(status, StatusCode::OK);
    let clones = body["clones"].as_array().unwrap();
    assert_eq!(clones.len(), 2, "the user's clone is not listed: {body}");
    assert_eq!(clones[0]["path"], format!("{repos}/x7c1/clean"));
    assert_eq!(clones[0]["repository"], "x7c1/clean");
    assert_eq!(clones[0]["removal_blocked_reason"], serde_json::Value::Null);
    assert_eq!(
        clones[0]["sessions"],
        serde_json::json!([]),
        "no session uses it"
    );
    assert_eq!(clones[0]["has_ignored_files"], true);
    assert_eq!(clones[0]["erase_kept_reason"], serde_json::Value::Null);
    assert_eq!(clones[1]["path"], format!("{repos}/x7c1/dirty"));
    assert_eq!(clones[1]["removal_blocked_reason"], "dirty");
    assert_eq!(clones[1]["has_ignored_files"], false);
    assert_eq!(clones[1]["erase_kept_reason"], "dirty");
}

/// Register a session working in `cwd` as a first hook would; with no live
/// pane in this process, it is closed.
async fn closed_session(state: &AppState, id: &str, cwd: &str) {
    state
        .interactor()
        .store()
        .register_session(delta_usecase::NewSession {
            id: id.into(),
            cwd: cwd.to_owned(),
            transcript_path: format!("/tmp/{id}.jsonl"),
            branch_at_launch: None,
            repo_root: None,
            repository_display_name: None,
        })
        .await
        .unwrap();
}

/// Each clone names the sessions that keep it — closed ones, every one of
/// them however many, and one waiting for the clone — and they are exactly
/// what a removal is refused for. (An open session is pinned by the
/// end-to-end suite, whose fake tmux can bind a pane.)
#[tokio::test]
async fn the_list_names_the_sessions_that_keep_each_clone() {
    let (state, repos, _user, _dirs) = state_with_clones().await;
    let (clean, dirty) = (format!("{repos}/x7c1/clean"), format!("{repos}/x7c1/dirty"));
    let closed_ids: Vec<String> = (1..=6).map(|n| format!("sess-closed-{n}")).collect();
    for id in &closed_ids {
        closed_session(&state, id, &clean).await;
    }
    state
        .interactor()
        .store()
        .insert_preparing_session(delta_usecase::PreparingSession {
            id: &delta_usecase::SessionId::from("sess-waiting"),
            clone_path: &dirty,
            repository: &delta_usecase::RepositoryRef {
                owner: "x7c1".into(),
                name: "dirty".into(),
            },
            provider: delta_usecase::AgentProvider::Claude,
            pull_request_number: None,
        })
        .await
        .unwrap();

    let (status, body) = request_json(&state, "GET", "/api/storage/delta-clones", None).await;

    assert_eq!(status, StatusCode::OK);
    let clones = body["clones"].as_array().unwrap();
    assert_eq!(clones[0]["path"], clean);
    assert_eq!(
        clones[0]["removal_blocked_reason"],
        "in_use_by_another_session"
    );
    let sessions = clones[0]["sessions"].as_array().unwrap();
    let mut listed: Vec<&str> = sessions
        .iter()
        .map(|session| session["id"].as_str().unwrap())
        .collect();
    listed.sort_unstable();
    assert_eq!(listed, closed_ids, "every session is listed: {body}");
    for session in sessions {
        assert_eq!(session["state"], "closed", "{session}");
        assert_eq!(session["title"], serde_json::Value::Null);
        assert_eq!(session["branch_at_launch"], serde_json::Value::Null);
    }
    assert_eq!(clones[1]["path"], dirty);
    assert_eq!(
        clones[1]["removal_blocked_reason"],
        "in_use_by_another_session"
    );
    assert_eq!(
        clones[1]["sessions"],
        serde_json::json!([{
            "id": "sess-waiting",
            "title": null,
            "branch_at_launch": null,
            "state": "waiting",
        }]),
        "the session waiting for the clone, listed once though its row names the clone too"
    );
    for path in [&clean, &dirty] {
        let (status, kept) = request_json(
            &state,
            "DELETE",
            "/api/storage/delta-clones",
            Some(&serde_json::json!({ "path": path }).to_string()),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            kept["kept_reason"], "in_use_by_another_session",
            "the sessions listed are what keeps {path}"
        );
    }
}

#[tokio::test]
async fn the_sizes_endpoint_gives_each_listed_clone_its_size() {
    let (state, repos, _user, _dirs) = state_with_clones().await;

    let (status, body) = request_json(&state, "GET", "/api/storage/delta-clones/sizes", None).await;

    assert_eq!(status, StatusCode::OK);
    let sizes = body["sizes"].as_array().unwrap();
    assert_eq!(sizes.len(), 2, "{body}");
    assert_eq!(sizes[0]["path"], format!("{repos}/x7c1/clean"));
    assert!(
        sizes[0]["bytes"].as_u64().unwrap() >= 100,
        "the ignored build output counts: {body}"
    );
    assert_eq!(sizes[0]["error"], serde_json::Value::Null);
    assert_eq!(sizes[1]["path"], format!("{repos}/x7c1/dirty"));
}

#[tokio::test]
async fn a_removal_takes_a_clean_clone_and_keeps_or_refuses_the_rest() {
    let (state, repos, user, _dirs) = state_with_clones().await;
    let body = |path: &str| serde_json::json!({ "path": path }).to_string();
    let (clean, dirty) = (format!("{repos}/x7c1/clean"), format!("{repos}/x7c1/dirty"));

    let (kept_status, kept) = request_json(
        &state,
        "DELETE",
        "/api/storage/delta-clones",
        Some(&body(&dirty)),
    )
    .await;
    let mut refused = Vec::new();
    for path in [
        user.clone(),
        format!("{repos}/x7c1/linked"),
        format!("{repos}/x7c1/../x7c1/clean"),
        format!("{repos}/x7c1/gone"),
    ] {
        refused.push(
            request_json(
                &state,
                "DELETE",
                "/api/storage/delta-clones",
                Some(&body(&path)),
            )
            .await,
        );
    }
    let (removed_status, removed) = request_json(
        &state,
        "DELETE",
        "/api/storage/delta-clones",
        Some(&body(&clean)),
    )
    .await;

    assert_eq!(kept_status, StatusCode::OK);
    assert_eq!(kept["removed"], false);
    assert_eq!(kept["kept_reason"], "dirty");
    assert!(Path::new(&dirty).join("notes.txt").exists());
    for (status, refusal) in refused {
        assert_eq!(status, StatusCode::CONFLICT, "{refusal}");
        assert_eq!(refusal["code"], "not_a_delta_clone");
    }
    assert!(
        Path::new(&user).join(".git").is_dir(),
        "the user's clone stays"
    );
    assert_eq!(removed_status, StatusCode::OK);
    assert_eq!(removed["removed"], true, "{removed}");
    assert_eq!(removed["trust_entry_kept"], serde_json::Value::Null);
    assert!(!Path::new(&clean).exists(), "the clone is gone");
}
