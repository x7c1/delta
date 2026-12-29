//! Shared setup for the session-removal tests: a closed session whose row says
//! where it ran and on which branch.

use delta_model::SessionId;

use crate::interactor::testing::*;
use crate::ports::NewSession;

/// The repository every removal test's worktree is cut from — outside
/// [`TEST_WORKTREE_BASE`], as a real worktree spawn's `repo_root` is.
pub(super) const REPO_ROOT: &str = "/repos/delta";

/// The path a worktree spawn of `id` lands at under the test worktree base.
pub(super) fn worktree_path(id: &str) -> String {
    format!("{TEST_WORKTREE_BASE}/x7c1-delta-{id}")
}

/// Register `id` as a closed session that ran in `cwd`, launched against
/// `repo_root` on `branch` — the columns a spawn records and removal reads.
pub(super) async fn closed_session(
    ix: &TestInteractor,
    id: &str,
    cwd: &str,
    repo_root: Option<&str>,
    branch: Option<&str>,
) -> SessionId {
    let (session, _) = ix
        .store()
        .register_session(NewSession {
            id: id.into(),
            cwd: cwd.into(),
            transcript_path: format!("/transcripts/{id}.jsonl"),
            branch_at_launch: branch.map(str::to_owned),
            repo_root: repo_root.map(str::to_owned),
            repository_display_name: None,
        })
        .await
        .unwrap();
    assert!(ix.bound_pane(&session.id).await.is_none(), "starts closed");
    session.id
}

/// A Delta home on disk, holding clones at `<home>/repos/<owner>/<repo>`.
pub(super) struct DeltaHome {
    dir: tempfile::TempDir,
}

impl DeltaHome {
    pub(super) fn new() -> Self {
        Self {
            dir: tempfile::tempdir().unwrap(),
        }
    }

    /// The home's path, as the interactor is given it.
    pub(super) fn path(&self) -> String {
        self.dir.path().to_string_lossy().into_owned()
    }

    /// Create a clone (a directory with `.git`) at
    /// `<home>/repos/<owner>/<repo>`, returning its resolved path — the path
    /// the removal reports.
    pub(super) fn clone(&self, owner: &str, repo: &str) -> String {
        let path = self.dir.path().join("repos").join(owner).join(repo);
        std::fs::create_dir_all(path.join(".git")).unwrap();
        canonical(&path)
    }
}

/// `path`, resolved.
pub(super) fn canonical(path: &std::path::Path) -> String {
    std::fs::canonicalize(path)
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

/// The parent directory of `path`.
pub(super) fn parent_of(path: &str) -> String {
    std::path::Path::new(path)
        .parent()
        .unwrap()
        .to_string_lossy()
        .into_owned()
}
