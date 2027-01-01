//! Shared setup for the erase tests.

use delta_model::SessionId;
use delta_time::Instant;

use crate::interactor::testing::*;
use crate::ports::NewSession;

/// The repository every scripted worktree is cut from — outside
/// [`TEST_WORKTREE_BASE`], as a real worktree spawn's `repo_root` is.
pub(super) const REPO_ROOT: &str = "/repos/delta";

/// Delta's home holding the worktree base, as the transport names it when the
/// base is the default `<home>/worktrees`.
pub(super) const HOME: &str = "/home/u/.delta";

/// A fixed "now" past every fixture's timestamp.
pub(super) fn now() -> Instant {
    Instant::from_epoch_secs(4_102_444_800).expect("in range") // 2100-01-01
}

/// The path of `name` under the test worktree base.
pub(super) fn under_base(name: &str) -> String {
    format!("{TEST_WORKTREE_BASE}/{name}")
}

/// Register `id` as a closed session that ran in the worktree Delta cut for
/// it, `<base>/x7c1-delta-<id>` on `delta-<id>`.
pub(super) async fn closed_worktree_session(ix: &TestInteractor, id: &str) -> SessionId {
    closed_session_in_worktree_of(ix, id, id).await
}

/// Register `id` as a closed session that ran in the worktree Delta cut for
/// session `owner`, on `owner`'s `delta-<owner>` branch: a second session
/// started on a branch that already had a worktree, which shares it.
pub(super) async fn closed_session_in_worktree_of(
    ix: &TestInteractor,
    id: &str,
    owner: &str,
) -> SessionId {
    let (session, _) = ix
        .store()
        .register_session(NewSession {
            id: id.into(),
            cwd: worktree_of(owner),
            transcript_path: format!("/transcripts/{id}.jsonl"),
            branch_at_launch: Some(format!("delta-{owner}")),
            repo_root: Some(REPO_ROOT.into()),
            repository_display_name: None,
        })
        .await
        .unwrap();
    session.id
}

/// The worktree [`closed_worktree_session`] records for `id`.
pub(super) fn worktree_of(id: &str) -> String {
    under_base(&format!("x7c1-delta-{id}"))
}

/// Create a clone at `<home>/repos/<owner>/<repo>`, returning its resolved
/// path.
pub(super) fn make_clone(home: &std::path::Path, owner: &str, repo: &str) -> String {
    let path = home.join("repos").join(owner).join(repo);
    std::fs::create_dir_all(path.join(".git")).unwrap();
    std::fs::canonicalize(&path)
        .unwrap()
        .to_string_lossy()
        .into_owned()
}

/// What the Storage list says erasing everything would do to each of Delta's
/// clones: its path and why the erase would keep it, sorted by path.
pub(super) async fn erase_preview(ix: &TestInteractor) -> Vec<(String, Option<crate::KeepReason>)> {
    let mut preview: Vec<_> = ix
        .list_delta_home_clones()
        .await
        .into_iter()
        .map(|clone| (clone.path, clone.erase_kept))
        .collect();
    preview.sort_by(|a, b| a.0.cmp(&b.0));
    preview
}
