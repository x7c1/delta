//! Shared setup for the tests of a session started from `owner/repo`.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use delta_model::{SessionId, SessionStatus};

use crate::interactor::testing::*;
use crate::ports::{AsyncEventReceiver, GhCli, SessionEvent, WorktreeStartPoint};
use crate::{AgentProvider, RepositoryRef, SendTarget, WorktreeSpec};

/// How long a test waits for a clone job or a launch before declaring the
/// behaviour broken. Only ever elapses on failure.
const WAIT: Duration = Duration::from_secs(5);

/// A test interactor wired for starting sessions from `x7c1/delta`: a Delta
/// home in a temporary directory, the `gh` fake, the async event seam, and a
/// git fake that knows Delta's clone of the repository as a repository whose
/// default branch is `main`.
pub(super) struct RepositoryStart {
    pub(super) ix: TestInteractor,
    pub(super) gh: Arc<FakeGhCli>,
    pub(super) events: AsyncEventReceiver,
    pub(super) home: tempfile::TempDir,
}

impl RepositoryStart {
    pub(super) fn new(gh: FakeGhCli) -> Self {
        let home = tempfile::tempdir().unwrap();
        let clone = clone_path(home.path());
        let canonical = FakeWorkspace::canonical(&clone);
        let git = FakeGitWorktree::default()
            .with_repo(&canonical, &canonical)
            .with_origin_url(&canonical, "https://github.com/x7c1/delta.git")
            .with_default_branch("main");
        let gh = Arc::new(gh);
        let (sink, events) = crate::ports::AsyncEventSink::channel();
        let ix = interactor_with_git(git)
            .with_gh_cli(Arc::clone(&gh) as Arc<dyn GhCli>)
            .with_event_sink(sink)
            .with_delta_home(home.path().to_str().unwrap());
        // The fake workspace stands in for the directory resolution the launch
        // runs once the clone is there.
        ix.workspace_fake()
            .existing_dirs
            .lock()
            .unwrap()
            .push(clone);
        Self {
            ix,
            gh,
            events,
            home,
        }
    }

    /// `<home>/repos/x7c1/delta`: where Delta's clone of the repository goes.
    pub(super) fn clone_path(&self) -> String {
        clone_path(self.home.path())
    }

    /// The temporary directory the clone is assembled in.
    pub(super) fn temp_path(&self) -> std::path::PathBuf {
        self.home.path().join("repos/x7c1/.delta-clone-tmp-delta")
    }

    /// Put a finished clone of the repository in Delta's home.
    pub(super) fn make_clone(&self) {
        std::fs::create_dir_all(Path::new(&self.clone_path()).join(".git")).unwrap();
    }

    /// Start a session from `x7c1/delta` with `text` as its first send,
    /// returning the session's id.
    pub(super) async fn start(&self, text: &str) -> SessionId {
        let (send, events) = self
            .ix
            .enqueue_send(from_repository(), text, None)
            .await
            .expect("a session started from a repository is accepted");
        assert!(events.is_empty(), "{events:?}");
        send.session_id
    }

    pub(super) async fn status(&self, id: &SessionId) -> SessionStatus {
        self.ix
            .store()
            .session(id)
            .await
            .unwrap()
            .expect("the session row exists")
            .status
    }

    /// Wait for the next `spawn_failed` on the seam, skipping progress.
    pub(super) async fn next_spawn_failed(&mut self) -> SessionEvent {
        loop {
            let event = tokio::time::timeout(WAIT, self.events.recv())
                .await
                .expect("a spawn_failed arrives")
                .expect("the event seam stays open");
            if matches!(event, SessionEvent::SpawnFailed { .. }) {
                return event;
            }
        }
    }

    /// Wait until the session's launch has started and its pane is pending.
    pub(super) async fn wait_until_pending(&self, id: &SessionId) {
        let deadline = std::time::Instant::now() + WAIT;
        while !self.ix.pending_session_ids().await.contains(id) {
            assert!(
                std::time::Instant::now() < deadline,
                "timed out waiting for the session to launch"
            );
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    }
}

/// `<home>/repos/x7c1/delta`.
fn clone_path(home: &Path) -> String {
    home.join("repos/x7c1/delta").to_str().unwrap().to_owned()
}

/// A new-session target naming `x7c1/delta`, in a worktree off its `HEAD`.
pub(super) fn from_repository() -> SendTarget {
    SendTarget::NewSessionFromRepository {
        repository: RepositoryRef {
            owner: "x7c1".to_owned(),
            name: "delta".to_owned(),
        },
        launch_option_ids: Vec::new(),
        worktree: WorktreeSpec::new(WorktreeStartPoint::Head),
        provider: AgentProvider::Claude,
        pull_request_number: None,
    }
}

/// Spin until `predicate` holds.
pub(super) async fn wait_until(mut predicate: impl FnMut() -> bool) {
    let deadline = std::time::Instant::now() + WAIT;
    while !predicate() {
        assert!(
            std::time::Instant::now() < deadline,
            "timed out waiting for the clone job to make progress"
        );
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
}
