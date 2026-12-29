//! The Repository tab's GitHub routes: `GET /api/github/repositories`, its
//! `search` and its `lookup`, against a scripted `gh` and a real clone in
//! Delta's home.

use std::path::Path;
use std::process::Command;

use super::*;
use axum::http::StatusCode;

/// A `gh` that is logged in and answers every listing with `x7c1/delta` and
/// `x7c1/other`, and finds `x7c1/delta` alone by name.
struct ScriptedGh;

fn github_repository(owner: &str, name: &str) -> delta_usecase::GithubRepository {
    delta_usecase::GithubRepository {
        owner: owner.into(),
        name: name.into(),
        disk_usage_kb: 600 * 1024,
        pushed_at: Some("2026-12-28T00:00:00Z".into()),
        default_branch: Some("main".into()),
        has_local_clone: false,
    }
}

fn scripted_page() -> delta_usecase::GithubRepositoryPage {
    delta_usecase::GithubRepositoryPage {
        repositories: vec![
            github_repository("x7c1", "delta"),
            github_repository("x7c1", "other"),
        ],
        has_more: true,
    }
}

#[async_trait::async_trait]
impl delta_usecase::GhCli for ScriptedGh {
    async fn is_authenticated(&self) -> bool {
        true
    }
    async fn search_prs(
        &self,
        _lens: delta_usecase::PullRequestLens,
    ) -> delta_usecase::Result<Vec<delta_usecase::PullRequest>> {
        Ok(Vec::new())
    }
    async fn recent_repositories(
        &self,
    ) -> delta_usecase::Result<delta_usecase::GithubRepositoryPage> {
        Ok(scripted_page())
    }
    async fn search_repositories(
        &self,
        _text: &str,
    ) -> delta_usecase::Result<delta_usecase::GithubRepositoryPage> {
        Ok(scripted_page())
    }
    async fn lookup_repository(
        &self,
        repository: &delta_usecase::RepositoryRef,
    ) -> delta_usecase::Result<Option<delta_usecase::GithubRepository>> {
        Ok((repository.slug() == "x7c1/delta").then(|| github_repository("x7c1", "delta")))
    }
    async fn default_branch(
        &self,
        _owner: &str,
        _name: &str,
    ) -> delta_usecase::Result<Option<String>> {
        Ok(Some("main".into()))
    }
    async fn clone_repo(
        &self,
        _owner: &str,
        _name: &str,
        _destination: &str,
        _progress: &(dyn Fn(delta_usecase::CloneProgress) + Send + Sync),
    ) -> delta_usecase::Result<()> {
        Err(delta_usecase::Error::Gh("not cloned in these tests".into()))
    }
}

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

/// A state with [`ScriptedGh`] whose Delta home holds a clone of `x7c1/delta`.
async fn state_with_a_clone_of_delta() -> AppState {
    let config = test_config();
    let clone = Path::new(&config.home).join("repos/x7c1/delta");
    std::fs::create_dir_all(&clone).unwrap();
    git(&clone, &["init", "-q"]);
    git(
        &clone,
        &[
            "remote",
            "add",
            "origin",
            "https://github.com/x7c1/delta.git",
        ],
    );
    let interactor = delta_bootstrap::build(&config, delta_usecase::NullCommsLog::arc())
        .await
        .unwrap()
        .with_gh_cli(Arc::new(ScriptedGh) as Arc<dyn delta_usecase::GhCli>);
    AppState::from_interactor(
        interactor,
        &config.tmux_socket,
        &config.auth_token,
        &config.hook_secret,
        crate::StorageInventory::from_config(&config),
    )
}

/// `(slug, has_local_clone)` for each repository in a listing's body.
fn clone_marks(body: &serde_json::Value) -> Vec<(String, bool)> {
    body["repositories"]
        .as_array()
        .unwrap()
        .iter()
        .map(|repository| {
            (
                format!(
                    "{}/{}",
                    repository["owner"].as_str().unwrap(),
                    repository["name"].as_str().unwrap()
                ),
                repository["has_local_clone"].as_bool().unwrap(),
            )
        })
        .collect()
}

#[tokio::test]
async fn the_recent_repositories_mark_the_one_delta_has_a_clone_of() {
    let state = state_with_a_clone_of_delta().await;

    let (status, body) = request_json(&state, "GET", "/api/github/repositories", None).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["gh_available"], true);
    assert_eq!(body["has_more"], true);
    assert_eq!(body["repositories"][0]["disk_usage_kb"], 600 * 1024);
    assert_eq!(
        clone_marks(&body),
        [
            ("x7c1/delta".to_owned(), true),
            ("x7c1/other".to_owned(), false)
        ]
    );
}

#[tokio::test]
async fn a_search_marks_the_one_delta_has_a_clone_of() {
    let state = state_with_a_clone_of_delta().await;

    let (status, body) = request_json(
        &state,
        "GET",
        "/api/github/repositories/search?q=x7c1%2Fdel",
        None,
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        clone_marks(&body),
        [
            ("x7c1/delta".to_owned(), true),
            ("x7c1/other".to_owned(), false)
        ]
    );
}

#[tokio::test]
async fn a_blank_search_is_a_bad_request() {
    let state = state_with_a_clone_of_delta().await;

    let (status, _) =
        request_json(&state, "GET", "/api/github/repositories/search?q=%20", None).await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_lookup_by_url_marks_the_clone() {
    let state = state_with_a_clone_of_delta().await;

    let (status, body) = request_json(
        &state,
        "GET",
        "/api/github/repositories/lookup?repository=https%3A%2F%2Fgithub.com%2Fx7c1%2Fdelta.git",
        None,
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["gh_available"], true);
    assert_eq!(body["repository"]["name"], "delta");
    assert_eq!(body["repository"]["has_local_clone"], true);
}

#[tokio::test]
async fn a_repository_github_does_not_show_is_a_not_found_with_its_code() {
    let state = state_with_a_clone_of_delta().await;

    let (status, body) = request_json(
        &state,
        "GET",
        "/api/github/repositories/lookup?repository=x7c1%2Fmissing",
        None,
    )
    .await;

    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["code"], "github_repository_not_found");
}

#[tokio::test]
async fn text_naming_no_repository_is_a_bad_request() {
    let state = state_with_a_clone_of_delta().await;

    let (status, _) = request_json(
        &state,
        "GET",
        "/api/github/repositories/lookup?repository=not%20a%20repository",
        None,
    )
    .await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn gh_unavailable_answers_every_route_with_the_flag_off() {
    let state = test_state_with_unavailable_gh().await;

    for uri in [
        "/api/github/repositories",
        "/api/github/repositories/search?q=delta",
    ] {
        let (status, body) = request_json(&state, "GET", uri, None).await;
        assert_eq!(status, StatusCode::OK, "{uri}: {body}");
        assert_eq!(body["gh_available"], false, "{uri}");
        assert_eq!(body["repositories"], serde_json::json!([]), "{uri}");
        assert_eq!(body["has_more"], false, "{uri}");
    }
    let (status, body) = request_json(
        &state,
        "GET",
        "/api/github/repositories/lookup?repository=x7c1%2Fdelta",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["gh_available"], false);
    assert_eq!(body["repository"], serde_json::Value::Null);
}
