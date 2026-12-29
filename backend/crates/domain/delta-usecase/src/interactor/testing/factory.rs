//! Construct the test interactor over the in-memory fakes, plus the accessors
//! tests use to reach into the fakes the interactor owns.

use std::sync::Arc;
use std::time::Duration;

use crate::agent::AgentAdapterFactory;
use crate::Interactor;

use super::{
    FakeAgentFactory, FakeGhCli, FakeGitWorktree, FakeStore, FakeTmux, FakeTranscript,
    FakeWorkspace,
};

/// The user-selected directory tests start a session in when they need no
/// particular one. The default [`FakeWorkspace`] knows it as an existing
/// directory and reports it canonicalized ([`FakeWorkspace::canonical`]).
pub(crate) const TEST_WORKDIR: &str = "/work";

/// The neutral base directory the test interactor places per-session git
/// worktrees under. Deliberately distinct from [`TEST_WORKDIR`] so a test can
/// assert a worktree lands under `worktree_base`, not in the selected
/// directory.
pub(crate) const TEST_WORKTREE_BASE: &str = "/worktrees";

/// The settings JSON the test interactor writes for each launch.
pub(crate) const TEST_SETTINGS_JSON: &str = r#"{"hooks":{}}"#;

/// The Delta-owned path the test interactor writes settings to and passes via
/// `claude --settings`. Outside any spawn workdir, on purpose.
pub(crate) const TEST_SETTINGS_PATH: &str = "/run/delta/settings.json";

/// The bound the tests pass to the background-tick fan-outs
/// (`poll_transcript`, `dispatch_ready_resumes`, `reap_stale_spawns`,
/// `sweep_echo_deadlines`).
///
/// Deliberately far longer than any test's actors take: for every test but the
/// one that *exercises* the bound, the fan-out must end because the actors
/// replied, never because the clock ran out — a tight default would turn a
/// loaded CI machine into a flake. The test that exercises the bound passes its
/// own short value.
pub(crate) const TICK_BOUND: Duration = Duration::from_secs(30);

/// The concrete interactor type the use-case tests build over the in-memory
/// fakes.
pub(crate) type TestInteractor =
    Interactor<FakeTmux, FakeTranscript, FakeStore, FakeWorkspace, FakeGitWorktree>;

pub(crate) fn interactor() -> TestInteractor {
    interactor_with_git(FakeGitWorktree::default())
}

/// Build a test interactor with a specific [`FakeGitWorktree`], for the
/// worktree spawn-wiring tests; everything else is the default fake.
pub(crate) fn interactor_with_git(git_worktree: FakeGitWorktree) -> TestInteractor {
    interactor_with_git_and_worktree_base(git_worktree, TEST_WORKTREE_BASE)
}

/// Like [`interactor_with_git`] but lets the caller override the
/// `worktree_base` the interactor is wired with. Used by the Repository tab
/// tests that need real existing paths under `worktree_base` (so the
/// session-derived clone rows survive the lazy-GC filter) — point this at a
/// `tempfile::tempdir()` and create the child directories under it.
pub(crate) fn interactor_with_git_and_worktree_base(
    git_worktree: FakeGitWorktree,
    worktree_base: impl Into<String>,
) -> TestInteractor {
    Interactor::new(
        FakeTmux::default(),
        FakeTranscript::default(),
        FakeStore::default(),
        FakeWorkspace::default(),
        git_worktree,
        worktree_base,
        TEST_SETTINGS_JSON,
        TEST_SETTINGS_PATH,
    )
}

/// Build a test interactor with a specific [`FakeWorkspace`] and
/// [`FakeGitWorktree`], for the Settings → Storage worktree tests, which
/// script the directories under the worktree base and what git says of each.
pub(crate) fn interactor_with_workspace_and_git(
    workspace: FakeWorkspace,
    git_worktree: FakeGitWorktree,
) -> TestInteractor {
    Interactor::new(
        FakeTmux::default(),
        FakeTranscript::default(),
        FakeStore::default(),
        workspace,
        git_worktree,
        TEST_WORKTREE_BASE,
        TEST_SETTINGS_JSON,
        TEST_SETTINGS_PATH,
    )
}

/// Build a test interactor with a specific [`FakeTmux`], [`FakeWorkspace`] and
/// [`FakeGitWorktree`], for erasing everything, which drives all three — and
/// whose tests share one [`CallJournal`](super::CallJournal) between the tmux
/// and git fakes to assert the order of their calls.
pub(crate) fn interactor_with_tmux_workspace_and_git(
    tmux: FakeTmux,
    workspace: FakeWorkspace,
    git_worktree: FakeGitWorktree,
) -> TestInteractor {
    Interactor::new(
        tmux,
        FakeTranscript::default(),
        FakeStore::default(),
        workspace,
        git_worktree,
        TEST_WORKTREE_BASE,
        TEST_SETTINGS_JSON,
        TEST_SETTINGS_PATH,
    )
}

/// Build a test interactor with both a specific [`FakeGitWorktree`] and a
/// shared [`FakeGhCli`], for the PR-tab use-case tests that need to
/// script both the local-clone registry (via the store + gateway-resolved
/// origin URLs) and the gh CLI's answers — and reach back into the gh
/// fake afterwards to inspect what the use case shelled out.
pub(crate) fn interactor_with_git_and_gh(
    git_worktree: FakeGitWorktree,
    gh_cli: Arc<FakeGhCli>,
) -> TestInteractor {
    interactor_with_git(git_worktree).with_gh_cli(gh_cli as Arc<dyn crate::ports::GhCli>)
}

/// Build a test interactor with a shared [`FakeGhCli`] **and** the async event
/// seam, returning the receiver alongside it.
///
/// What the repository-clone tests need: the clone runs on a spawned task and
/// reports its outcome on the seam, so the receiver is the only way to observe
/// that a job finished at all — and the shared gh fake is where the test scripts
/// (and afterwards inspects) the `gh repo clone` invocation.
pub(crate) fn interactor_with_gh_and_event_sink(
    gh_cli: Arc<FakeGhCli>,
) -> (TestInteractor, crate::ports::AsyncEventReceiver) {
    let (sink, receiver) = crate::ports::AsyncEventSink::channel();
    (
        interactor()
            .with_gh_cli(gh_cli as Arc<dyn crate::ports::GhCli>)
            .with_event_sink(sink),
        receiver,
    )
}

/// Build a test interactor with a Codex [`AgentAdapterFactory`] wired in, for
/// the terminal-less Codex session-creation tests. Everything else is the
/// default fake set.
pub(crate) fn interactor_with_codex_factory(factory: Arc<FakeAgentFactory>) -> TestInteractor {
    interactor().with_adapter_factory(factory as Arc<dyn AgentAdapterFactory>)
}

/// Build a test interactor with both a specific [`FakeGitWorktree`] and a Codex
/// [`AgentAdapterFactory`] — for the PR-origin Codex spawn tests, which need to
/// script the local git repo (so the worktree resolves) *and* drive the Codex
/// adapter (so a terminal-less session is created in that worktree).
pub(crate) fn interactor_with_git_and_codex_factory(
    git_worktree: FakeGitWorktree,
    factory: Arc<FakeAgentFactory>,
) -> TestInteractor {
    interactor_with_git(git_worktree).with_adapter_factory(factory as Arc<dyn AgentAdapterFactory>)
}

/// Build a test interactor with a specific [`FakeGitWorktree`], a Codex
/// [`AgentAdapterFactory`] **and** the async event seam, returning the receiver
/// alongside it.
///
/// What the deferred adapter-backed launch tests need at once: the git fake to
/// script (or hold) the worktree build the launch task runs, the adapter factory
/// to drive (or fail) the connect, and the seam because a Codex spawn's outcome
/// — `session_registered` or `spawn_failed` — is announced *after* the accepting
/// request returned, so it is observable nowhere else.
pub(crate) fn interactor_with_git_and_codex_factory_and_event_sink(
    git_worktree: FakeGitWorktree,
    factory: Arc<FakeAgentFactory>,
) -> (TestInteractor, crate::ports::AsyncEventReceiver) {
    let (sink, receiver) = crate::ports::AsyncEventSink::channel();
    (
        interactor_with_git_and_codex_factory(git_worktree, factory).with_event_sink(sink),
        receiver,
    )
}

/// Build a test interactor with the async event seam wired, returning the
/// receiver alongside it — the only way to observe an event emitted *outside*
/// a call's synchronous `Vec<SessionEvent>` return, such as a parked send
/// announced from inside a turn transition.
pub(crate) fn interactor_with_event_sink() -> (TestInteractor, crate::ports::AsyncEventReceiver) {
    let (sink, receiver) = crate::ports::AsyncEventSink::channel();
    (interactor().with_event_sink(sink), receiver)
}

/// Build a test interactor with a Codex [`AgentAdapterFactory`] **and** the
/// async event seam, returning the receiver alongside it.
///
/// Everything a Codex session produces after the driving call returned — the
/// pump's turn ends, permission settles, and the session-death signals — leaves
/// on that seam, so a test asserting what the *browser* is told (rather than only
/// the queryable state) needs both wired at once.
pub(crate) fn interactor_with_codex_factory_and_event_sink(
    factory: Arc<FakeAgentFactory>,
) -> (TestInteractor, crate::ports::AsyncEventReceiver) {
    let (sink, receiver) = crate::ports::AsyncEventSink::channel();
    (
        interactor_with_codex_factory(factory).with_event_sink(sink),
        receiver,
    )
}

/// Build a test interactor with a specific [`FakeTmux`], for the tests that
/// script the pane driver — a launch that fails, or one held open on a
/// [`TmuxGate`](super::TmuxGate) so the window before the pane exists can be
/// observed. Everything else is the default fake set.
pub(crate) fn interactor_with_tmux(tmux: FakeTmux) -> TestInteractor {
    Interactor::new(
        tmux,
        FakeTranscript::default(),
        FakeStore::default(),
        FakeWorkspace::default(),
        FakeGitWorktree::default(),
        TEST_WORKTREE_BASE,
        TEST_SETTINGS_JSON,
        TEST_SETTINGS_PATH,
    )
}

/// Build a test interactor with hook-reported transcript paths confined to
/// `root` — the production configuration, which the default fake set leaves
/// off. Point it at a `tempfile::tempdir()`: `root` itself is the one thing
/// confinement requires to exist, while the transcript path named under it need
/// not — that missing-directory shape is the one production hits first.
pub(crate) fn interactor_with_transcript_root(root: impl Into<String>) -> TestInteractor {
    interactor().with_transcript_root(root)
}

/// An interactor whose tmux dispatch always fails.
pub(crate) fn interactor_with_failing_tmux() -> TestInteractor {
    interactor_with_tmux(FakeTmux {
        fail: true,
        ..Default::default()
    })
}

/// An interactor whose tmux session launch (`create_session`) always fails.
pub(crate) fn interactor_with_failing_create_session() -> TestInteractor {
    interactor_with_tmux(FakeTmux {
        fail_create: true,
        ..Default::default()
    })
}

/// Build a test interactor with a specific [`FakeGitWorktree`] **and** the
/// async event seam, returning the receiver alongside it.
///
/// What the deferred-launch tests need: the launch preparation (including the
/// worktree build the fake scripts) runs on a background task, so a failure
/// reaches the browser on the seam rather than as an error response.
pub(crate) fn interactor_with_git_and_event_sink(
    git_worktree: FakeGitWorktree,
) -> (TestInteractor, crate::ports::AsyncEventReceiver) {
    let (sink, receiver) = crate::ports::AsyncEventSink::channel();
    (
        interactor_with_git(git_worktree).with_event_sink(sink),
        receiver,
    )
}

/// Build a failing-launch interactor with the async event seam wired,
/// returning the receiver alongside it.
///
/// A launch failure is no longer synchronous — the send is accepted before the
/// launch runs — so the `SpawnFailed` it produces leaves on the seam. A test
/// that wants to observe the failure at all needs both halves.
pub(crate) fn interactor_with_failing_create_session_and_event_sink(
) -> (TestInteractor, crate::ports::AsyncEventReceiver) {
    let (sink, receiver) = crate::ports::AsyncEventSink::channel();
    (
        interactor_with_failing_create_session().with_event_sink(sink),
        receiver,
    )
}

/// The transcript path the seed-session test hooks (`submit`/`session_start`)
/// install on the session row. Tests that fire `PreToolUse` / `PostToolUse` /
/// `PermissionRequest` against the seeded session use this same path so the
/// hook is recognised as belonging to the parent session (and not filtered
/// out as a nested subagent's hook by the transcript-path guard).
pub(crate) const SEED_TRANSCRIPT_PATH: &str = "/tmp/t.jsonl";

// Helper accessors used only in tests to reach into the fakes the interactor owns.
impl TestInteractor {
    /// Spawn a fresh, prompt-less Claude session in [`TEST_WORKDIR`].
    pub(crate) async fn new_session(&self) -> crate::error::Result<()> {
        self.new_session_in(TEST_WORKDIR.to_owned()).await
    }

    /// Register `sess-1` as an open, ready, idle session.
    ///
    /// Fires the first `UserPromptSubmit` (which registers the session) and then
    /// a `Stop`, so the registration turn completes and `turn_active` is clear.
    /// A bare `UserPromptSubmit` marks the turn in flight, so tests that go on to
    /// dispatch a branch/quoted send must start from an idle session — otherwise
    /// that send would be queued behind the still-open registration turn.
    ///
    /// It also binds a live, ready pane for `sess-1`, so a following send
    /// dispatches immediately on the normal path rather than resuming the session
    /// (which, under the readiness gate, would hold the first keystroke). The
    /// resume gate has its own focused tests; the defer/enqueue tests want a
    /// plain open session.
    pub(crate) async fn seed_session(&self) {
        self.on_user_prompt_submit(super::submit("seed"))
            .await
            .unwrap();
        self.on_stop(crate::ports::StopHook {
            session_id: delta_model::SessionId::from("sess-1"),
            stop_reason: None,
        })
        .await
        .unwrap();
        self.bind_open_session("delta-seed", &delta_model::SessionId::from("sess-1"))
            .await;
    }

    /// Run the echo-deadline sweep as of `now` plus
    /// [`QUEUED_SEND_RECORD_WAIT`], `now` being read after whatever compaction
    /// signal the test fired: the moment a re-type that signal scheduled is
    /// decided.
    ///
    /// [`QUEUED_SEND_RECORD_WAIT`]: crate::interactor::session_actor::runtime::QUEUED_SEND_RECORD_WAIT
    pub(crate) async fn sweep_after_queued_send_record_wait(&self) {
        self.sweep_echo_deadlines(
            std::time::Instant::now()
                + crate::interactor::session_actor::runtime::QUEUED_SEND_RECORD_WAIT,
            TICK_BOUND,
        )
        .await;
    }

    pub(crate) fn transcript_fake(&self) -> &FakeTranscript {
        self.transcript()
    }

    pub(crate) fn tmux_fake(&self) -> &FakeTmux {
        self.tmux()
    }

    pub(crate) fn workspace_fake(&self) -> &FakeWorkspace {
        self.workspace()
    }

    pub(crate) fn git_worktree_fake(&self) -> &FakeGitWorktree {
        self.git_worktree()
    }
}
