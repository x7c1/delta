//! The credential each Claude launch is issued — the board plugin written at
//! start, the session's credentials file, and its token — and its withdrawal
//! when the session ends.

use std::os::unix::fs::PermissionsExt as _;

use board_client::Credentials;
use delta_usecase::BoardCredentialIssuer;

use super::*;

/// Register a session working in `cwd`, without minting it a token.
async fn register_in(state: &AppState, id: &str, cwd: &Path) {
    state
        .interactor()
        .store()
        .register_session(NewSession {
            id: id.into(),
            cwd: cwd.to_string_lossy().into_owned(),
            transcript_path: format!("/tmp/{id}.jsonl"),
            branch_at_launch: None,
            repo_root: None,
            repository_display_name: None,
        })
        .await
        .unwrap();
}

/// Issue `id` its credential, as a launch does, and read the file back.
fn issue(state: &AppState, id: &str, cwd: &Path) -> (std::path::PathBuf, Credentials) {
    let credential = state
        .board_credentials()
        .issue(&SessionId::from(id), &cwd.to_string_lossy())
        .unwrap();
    let path = std::path::PathBuf::from(&credential.credentials_path);
    let credentials: Credentials = serde_json::from_str(&read(&path)).unwrap();
    (path, credentials)
}

fn mode(path: &Path) -> u32 {
    std::fs::metadata(path).unwrap().permissions().mode() & 0o777
}

#[tokio::test]
async fn the_plugin_is_written_at_start_and_runs_this_executable() {
    let config = test_config();
    let _state = AppState::build(&config).await.unwrap();

    let plugin = config.data_layout().board_plugin(config.port);
    let manifest: serde_json::Value =
        serde_json::from_str(&read(plugin.join(".claude-plugin/plugin.json"))).unwrap();
    assert_eq!(manifest["name"], "delta", "the skill is delta:board");
    assert_eq!(
        read(plugin.join("skills/board/SKILL.md")),
        board_client::SKILL
    );
    let command = plugin.join("bin/delta-board");
    assert_eq!(mode(&command), 0o755, "the command is executable");
    let executable = std::env::current_exe().unwrap();
    assert!(
        read(&command).contains(&format!(
            "exec {} board \"$@\"",
            delta_bootstrap::shell_quote(&executable.to_string_lossy())
        )),
        "{}",
        read(&command)
    );
}

#[tokio::test]
async fn a_credentials_file_is_owner_only_and_its_token_reaches_the_session_s_boards() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    register_in(&state, "sess-a", cwd.path()).await;

    let (path, credentials) = issue(&state, "sess-a", cwd.path());

    assert_eq!(mode(&path), 0o600, "the file is owner-only");
    assert_eq!(mode(path.parent().unwrap()), 0o700, "so is its directory");
    assert_eq!(credentials.url, "http://127.0.0.1:7878");
    assert_eq!(credentials.workdir, cwd.path().to_string_lossy());
    let (status, _) = board(
        &state,
        &credentials.token,
        "POST",
        "/board/boards",
        Some(serde_json::json!({ "path": "a.board.json", "title": "A" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(
        cwd.path().join("a.board.json").exists(),
        "the token reaches the session's own working directory"
    );
}

#[tokio::test]
async fn closing_the_session_withdraws_its_credential() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    register_in(&state, "sess-a", cwd.path()).await;
    let (path, credentials) = issue(&state, "sess-a", cwd.path());

    let (status, _) = request_json(&state, "POST", "/api/sessions/sess-a/close", None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, _) = board(&state, &credentials.token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "the token is revoked");
    assert!(!path.exists(), "the credentials file is removed");
}

#[tokio::test]
async fn deleting_the_session_withdraws_its_credential() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    register_in(&state, "sess-a", cwd.path()).await;
    let (path, credentials) = issue(&state, "sess-a", cwd.path());

    let (status, _) = request_json(&state, "DELETE", "/api/sessions/sess-a", None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    let (status, _) = board(&state, &credentials.token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED, "the token is revoked");
    assert!(!path.exists(), "the credentials file is removed");
}

#[tokio::test]
async fn a_resume_replaces_the_token() {
    let state = test_state().await;
    let cwd = tempfile::tempdir().unwrap();
    register_in(&state, "sess-a", cwd.path()).await;
    let (first_path, first) = issue(&state, "sess-a", cwd.path());

    let (second_path, second) = issue(&state, "sess-a", cwd.path());

    assert_eq!(first_path, second_path, "one file per session");
    assert_ne!(first.token, second.token);
    let (status, _) = board(&state, &first.token, "GET", "/board/boards", None).await;
    assert_eq!(
        status,
        StatusCode::UNAUTHORIZED,
        "the earlier token is refused"
    );
    let (status, _) = board(&state, &second.token, "GET", "/board/boards", None).await;
    assert_eq!(status, StatusCode::OK, "the new one is accepted");
}

#[tokio::test]
async fn a_restart_removes_the_credentials_an_earlier_run_left() {
    let config = test_config();
    let state = AppState::build(&config).await.unwrap();
    let cwd = tempfile::tempdir().unwrap();
    register_in(&state, "sess-a", cwd.path()).await;
    let (path, _) = issue(&state, "sess-a", cwd.path());
    drop(state);

    let _state = AppState::build(&config).await.unwrap();

    assert!(!path.exists(), "its token died with the earlier run");
}
