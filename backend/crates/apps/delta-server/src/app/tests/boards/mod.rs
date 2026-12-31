//! The board API (`/board/*`): its credential, the paths it reaches, the
//! changes it makes to board files and the events they send, deleting a
//! board file, its listing, the agent's board command (`board_client`) run
//! against it, and the browser's reads and changes of the same boards and
//! their comment threads (`/api/sessions/{id}/…`). Each submodule covers one
//! of these; this module holds the helpers they share.

mod browser;
mod browser_changes;
mod browser_comments;
mod browser_resolution;
mod changes;
mod cli;
mod cli_comments;
mod cli_groups;
mod cli_skill;
mod comments;
mod credential;
mod deleting;
mod events;
mod groups;
mod history;
mod lanes;
mod listing;
mod paths;
mod session_credentials;
mod surface;

use super::*;
use axum::http::StatusCode;
use delta_model::Board;
use delta_usecase::{NewSession, SessionId};
use std::path::Path;

/// Register a session working in `cwd`, and mint its board token.
async fn session_in(state: &AppState, id: &str, cwd: &Path) -> String {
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
    state.board_tokens().mint(&SessionId::from(id))
}

/// Drive one request through the router with `authorization` as given (no
/// header when `None`), reading back its status and its body (JSON, `null`
/// when empty).
async fn send(
    state: &AppState,
    authorization: Option<&str>,
    method: &str,
    uri: &str,
    body: Option<serde_json::Value>,
) -> (StatusCode, serde_json::Value) {
    use tower::ServiceExt;

    let mut request = axum::http::Request::builder()
        .header("host", "127.0.0.1")
        .method(method)
        .uri(uri);
    if let Some(authorization) = authorization {
        request = request.header("authorization", authorization);
    }
    if body.is_some() {
        request = request.header("content-type", "application/json");
    }
    let body = body.map_or_else(axum::body::Body::empty, |body| {
        axum::body::Body::from(body.to_string())
    });
    let response = router(state.clone())
        .oneshot(request.body(body).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let value = if bytes.is_empty() {
        serde_json::Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or_else(|_| {
            serde_json::Value::String(String::from_utf8_lossy(&bytes).into_owned())
        })
    };
    (status, value)
}

/// [`send`] with `token` as a bearer token.
async fn board(
    state: &AppState,
    token: &str,
    method: &str,
    uri: &str,
    body: Option<serde_json::Value>,
) -> (StatusCode, serde_json::Value) {
    send(state, Some(&format!("Bearer {token}")), method, uri, body).await
}

/// A board on disk at `cwd/relative`, written the way the API writes one.
fn board_file_at(cwd: &Path, relative: &str, id: &str, title: &str) {
    let board = Board::new(id.into(), title.to_owned()).unwrap();
    board_file::write(cwd.join(relative), &board).unwrap();
}

fn read(path: impl AsRef<Path>) -> String {
    std::fs::read_to_string(path).unwrap()
}

/// The revision a board file holding `text` has: the hex SHA-256 of its bytes,
/// computed here independently of the server's own code.
fn revision_of(text: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn listed_paths(listing: &serde_json::Value) -> Vec<&str> {
    listing["boards"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| entry["path"].as_str().unwrap())
        .collect()
}
