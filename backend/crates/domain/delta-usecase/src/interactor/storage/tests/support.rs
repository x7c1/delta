//! Shared setup for the Storage tests.

use crate::interactor::testing::*;
use crate::ports::NewSession;

/// The repository every scripted worktree belongs to.
pub(super) const REPO_ROOT: &str = "/repos/delta";

/// The path of `name` under the test worktree base.
pub(super) fn under_base(name: &str) -> String {
    format!("{TEST_WORKTREE_BASE}/{name}")
}

/// Register a session that works in `cwd`.
pub(super) async fn session_in(ix: &TestInteractor, id: &str, cwd: &str) {
    session_on(ix, id, cwd, None).await;
}

/// Register a session that works in `cwd`, launched on `branch`.
pub(super) async fn session_on(ix: &TestInteractor, id: &str, cwd: &str, branch: Option<&str>) {
    ix.store()
        .register_session(NewSession {
            id: id.into(),
            cwd: cwd.into(),
            transcript_path: format!("/transcripts/{id}.jsonl"),
            branch_at_launch: branch.map(str::to_owned),
            repo_root: Some(REPO_ROOT.into()),
            repository_display_name: None,
        })
        .await
        .unwrap();
}

/// Create one of Delta's clones (a directory with `.git`) at
/// `<home>/repos/<owner>/<repo>`, returning its resolved path — the path the
/// Storage list gives it.
pub(super) fn delta_clone(home: &std::path::Path, owner: &str, repo: &str) -> String {
    let path = home.join("repos").join(owner).join(repo);
    std::fs::create_dir_all(path.join(".git")).unwrap();
    resolved(&path)
}

/// `path`, resolved.
pub(super) fn resolved(path: &std::path::Path) -> String {
    std::fs::canonicalize(path)
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

/// `home` as the interactor is given it.
pub(super) fn home_path(home: &tempfile::TempDir) -> String {
    home.path().to_string_lossy().into_owned()
}

/// Register a closed session that worked from `repo_root` in `cwd`.
pub(super) async fn session_from(ix: &TestInteractor, id: &str, cwd: &str, repo_root: &str) {
    ix.store()
        .register_session(NewSession {
            id: id.into(),
            cwd: cwd.into(),
            transcript_path: format!("/transcripts/{id}.jsonl"),
            branch_at_launch: None,
            repo_root: Some(repo_root.into()),
            repository_display_name: None,
        })
        .await
        .unwrap();
}

/// Insert `id` as a session that waits for Delta to clone `owner/name` into
/// `clone_path` — the row a repository start writes before the launch.
pub(super) async fn waiting_session(
    ix: &TestInteractor,
    id: &str,
    owner: &str,
    name: &str,
    clone_path: &str,
) {
    ix.store()
        .insert_preparing_session(crate::ports::PreparingSession {
            id: &delta_model::SessionId::from(id),
            clone_path,
            repository: &crate::RepositoryRef {
                owner: owner.to_owned(),
                name: name.to_owned(),
            },
            provider: crate::AgentProvider::Claude,
            pull_request_number: None,
        })
        .await
        .unwrap();
}
