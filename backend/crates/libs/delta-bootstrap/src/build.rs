//! The composition root's wiring: [`build`] and the environment it reads.

use std::sync::Arc;

use binary_detector::PathBinaryDetector;
use codex_agent::CodexAdapterFactory;
use delta_sqlite::SqliteStore;
use delta_transcript::JsonlTranscript;
use delta_usecase::{
    AgentAdapterFactory, BinaryDetector, CommsLogSink, ExternalOpener, GhCli, Interactor,
    LaunchOptionVocabulary,
};
use external_opener::SystemOpener;
use gh_cli::Gh;
use git_worktree::Git;
use tmux_driver::Tmux;
use workspace_fs::FsWorkspace;

use crate::ensure_tmux_available::ensure_tmux_available;
use crate::{
    all_launch_option_presets, AppInteractor, Config, Error, GatewayLaunchOptionVocabulary, Result,
};

mod child_path;
use child_path::child_path;

mod codex_launch_for;
use codex_launch_for::codex_launch_for;

#[cfg(test)]
pub(crate) mod testing;

/// Construct the wired [`AppInteractor`] from configuration.
///
/// Every path comes from the configuration's [`DataLayout`](crate::DataLayout),
/// whose directories the caller has already created
/// ([`DataLayout::create_dirs`](crate::DataLayout::create_dirs)): the database
/// opened here, the session settings file and the tmux configuration.
///
/// Opening the store applies the schema migration. The transcript path is not
/// needed here — it is learned from the first `UserPromptSubmit` hook. The
/// stateless [`Tmux`] driver mints a fresh tmux session per spawn, so no fixed
/// session name is configured.
///
/// `comms_log` receives the JSON-RPC frames every adapter-driven session
/// exchanges with its provider, for the browser's comms-log inspector. Passed in
/// (rather than created here) because the transport layer serves the same
/// instance on `/comms`; a caller with no inspector passes
/// [`delta_usecase::NullCommsLog`].
///
/// Boot-time send reconcile: every `dispatched` row surviving from the
/// previous process is restored here — returned to `queued` with the
/// `held_at` marker set — before any session actor exists. A restored
/// row stays visible in the open-send list but never auto-dispatches; the
/// user explicitly releases (or cancels) it from the UI. See
/// [`SendStore::restore_all_dispatched`] for why the sweep is exact at
/// that moment and why the rows are restored rather than requeued or
/// cancelled.
///
/// Boot-time launch-option reconcile: the launch options Delta *ships* — the
/// declared per-provider catalogs, read through [`launch_option_catalog`] — are
/// materialized into the registry here too, so a shipped option is already a
/// real row the first time Settings is opened, and reappears by itself after a
/// database reset. Idempotent, and it preserves each row's `default_enabled`
/// flag, which is the user's — see the use case's
/// `reconcile_builtin_launch_options` for why that one field is the only thing
/// it has to protect.
///
/// Boot-time sweep of interrupted preparations: a session the previous process
/// left waiting for a repository's clone is marked `failed` here, with a reason
/// saying its preparation was interrupted, before any session actor exists.
/// The clone died with that process and nothing resumes it on its own;
/// starting the session again does. Its sends are kept.
///
/// Boot-time sweep of unseen boards: what the store keeps by a board's id
/// (its discussions, kept layout, recorded changes and the sessions' read
/// positions in them) is removed here for every board id not listed or
/// opened for [`UNSEEN_BOARD_RETENTION_DAYS`], and how many were removed is
/// logged. Deleting a board's file removes none of it, since the same board
/// may still exist on another branch or worktree. A failure is logged and
/// does not stop the start: nothing depends on the sweep, and the next start
/// sweeps again.
///
/// Host requirements: `tmux` must be resolvable before anything else is wired.
/// See `ensure_tmux_available` for why that is checked here rather than
/// left to the first launch. The probe searches the `PATH` the spawns run with
/// (`child_path`) and takes no substitute detector, so every caller needs
/// tmux installed — the tests that wire this root (the server's route tests
/// among them) as much as a real boot.
///
/// Child environment: [`Config::child_env`] is handed to every gateway that
/// spawns a process — the tmux driver, git, gh, the external opener and the
/// Codex app-server launch — and its `PATH` to the binary detector, so no
/// spawn site reads global state for it.
///
/// [`SendStore::restore_all_dispatched`]: delta_usecase::SendStore::restore_all_dispatched
/// [`launch_option_catalog`]: crate::launch_option_catalog()
/// [`UNSEEN_BOARD_RETENTION_DAYS`]: delta_usecase::UNSEEN_BOARD_RETENTION_DAYS
pub async fn build(config: &Config, comms_log: Arc<dyn CommsLogSink>) -> Result<AppInteractor> {
    // Real PATH probe. Constructing it touches no filesystem; the first probe
    // per binary does, then memoises. Built here, ahead of the store, because
    // the startup tmux check below is the first thing it serves; the same
    // instance is injected into the interactor for the provider-availability
    // endpoint, so both read one memo.
    let binary_detector: Arc<dyn BinaryDetector> =
        Arc::new(PathBinaryDetector::new(child_path(config)));
    ensure_tmux_available(binary_detector.as_ref()).await?;
    let layout = config.data_layout();
    let store = SqliteStore::open(&layout.database().to_string_lossy())?;
    let restored = delta_usecase::SendStore::restore_all_dispatched(&store).await?;
    if restored > 0 {
        tracing::info!(
            restored,
            "restored dispatched sends orphaned by the previous process; \
             they await an explicit release or cancel from the UI"
        );
    }
    forget_unseen_boards(&store).await;
    let transcript = JsonlTranscript::new();
    let tmux = Tmux::new(
        config.tmux_socket.clone(),
        layout.tmux_conf().to_string_lossy().into_owned(),
        config.child_env.clone(),
    );
    let workspace = FsWorkspace::new();
    let git_worktree = Git::new(config.child_env.clone());
    let gh_cli: Arc<dyn GhCli> = Arc::new(Gh::new(config.child_env.clone()));
    let external_opener: Arc<dyn ExternalOpener> =
        Arc::new(SystemOpener::new(config.child_env.clone()));
    // The factory carries only Codex launch config, so this spawns no `codex
    // app-server` process at startup — a machine without Codex still boots
    // normally; the spawn is deferred to the first Codex session's `connect()`.
    // Registered into the interactor's adapter-factory registry below, which is
    // what dispatches a Codex session onto the terminal-less adapter path.
    // Resolve the Codex launch config once and reuse its binary for both the
    // adapter factory (what a Codex spawn launches) and the availability probe
    // (what `/api/providers` reports), so the two can never diverge.
    let codex_launch = codex_launch_for(config);
    let codex_bin = codex_launch.codex_bin.clone();
    // The comms log is injected here rather than resolved inside the adapter: it
    // is an observability gateway the transport layer owns (it is also what
    // serves `/comms`), and a provider whose wire is not inspectable simply never
    // records into it — so no per-provider branch appears anywhere.
    let codex_adapter_factory: Arc<dyn AgentAdapterFactory> =
        Arc::new(CodexAdapterFactory::new(codex_launch).with_comms_log(comms_log));
    let session_settings = config.session_settings();
    let interactor = Interactor::new(
        Box::new(tmux) as Box<dyn delta_usecase::TmuxDriver>,
        Box::new(transcript) as Box<dyn delta_usecase::Transcript>,
        Box::new(store) as Box<dyn delta_usecase::SessionStore>,
        Box::new(workspace) as Box<dyn delta_usecase::Workspace>,
        Box::new(git_worktree) as Box<dyn delta_usecase::GitWorktree>,
        config.worktree_base.clone(),
        session_settings.json,
        config.session_settings_path(),
    )
    .with_session_settings_files(session_settings.files)
    .with_launch_config(config.launch.clone())
    .with_transcript_root(config.transcript_root.clone())
    .with_delta_home(config.home.clone())
    .with_gh_cli(gh_cli)
    .with_external_opener(external_opener)
    .with_adapter_factory(codex_adapter_factory)
    .with_codex_bin(codex_bin)
    .with_binary_detector(binary_detector)
    .with_launch_option_vocabulary(
        Arc::new(GatewayLaunchOptionVocabulary) as Arc<dyn LaunchOptionVocabulary>
    );
    // Boot-time launch-option reconcile (see this function's doc), in the same
    // place as the send sweep above. The whole declared catalog in one call,
    // because reconciliation's closing sweep is registry-wide — see
    // `all_launch_option_presets`.
    interactor
        .reconcile_builtin_launch_options(&all_launch_option_presets())
        .await
        .map_err(Error::BuiltinLaunchOptions)?;
    // Boot-time sweep of interrupted preparations (see this function's doc).
    interactor
        .fail_interrupted_preparations()
        .await
        .map_err(Error::InterruptedPreparations)?;
    Ok(interactor)
}

/// The boot-time sweep of unseen boards (see [`build`]).
async fn forget_unseen_boards(store: &SqliteStore) {
    use delta_usecase::{SeenBoardStore, UNSEEN_BOARD_RETENTION_DAYS};
    match store
        .forget_unseen_boards(UNSEEN_BOARD_RETENTION_DAYS)
        .await
    {
        Ok(removed) => tracing::info!(
            removed,
            unseen_days = UNSEEN_BOARD_RETENTION_DAYS,
            "removed the kept data of the boards not seen for the retention period"
        ),
        Err(err) => tracing::error!(
            error = %delta_usecase::with_causes(&err),
            "could not remove the kept data of the boards not seen for the retention period"
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use delta_model::AgentProvider;
    use delta_usecase::NullCommsLog;

    use super::testing::test_config;

    mod retired_preset;

    /// The database file `config` opens.
    fn database(config: &Config) -> String {
        config
            .data_layout()
            .database()
            .to_string_lossy()
            .into_owned()
    }

    /// Wiring succeeds against a fresh data directory.
    ///
    /// Runs the real host-requirement probe (see [`build`]), so it needs tmux on
    /// the test host's `PATH`. CI installs it for the backend job.
    #[tokio::test]
    async fn build_wires_an_interactor_in_a_fresh_data_dir() {
        let dir = tempfile::tempdir().unwrap();
        assert!(
            build(&test_config(&dir), NullCommsLog::arc()).await.is_ok(),
            "wiring failed; if this host has no tmux on PATH that is the cause — \
             `build` refuses to wire without it"
        );
    }

    /// The wired settings write keeps the hook secret out of every command
    /// line: the settings' commands name owner-only `curl` configurations
    /// written next to the settings file, and only those hold the secret.
    #[tokio::test]
    async fn the_hook_secret_is_written_only_to_owner_only_curl_configs() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let config = test_config(&dir);
        let interactor = build(&config, NullCommsLog::arc()).await.unwrap();

        interactor.refresh_session_settings().await.unwrap();

        let settings = std::fs::read_to_string(config.session_settings_path()).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&settings).unwrap();
        for command in [
            &parsed["statusLine"]["command"],
            &parsed["hooks"]["SessionStart"][0]["hooks"][0]["command"],
        ] {
            let command = command.as_str().unwrap();
            assert!(!command.contains(&*config.hook_secret), "{command}");
        }
        for endpoint in ["session-start", "status-line"] {
            let path = config.data_layout().hook_curl_config(config.port, endpoint);
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600, "{}", path.display());
            let contents = std::fs::read_to_string(&path).unwrap();
            assert!(contents.contains(&*config.hook_secret), "{contents}");
        }
    }

    /// The wired vocabulary is the gateway classifications, per provider — the
    /// danger predicate reads the pair, not the name alone.
    ///
    /// Pinned through the port (not the free function) because the port is what
    /// the domain consults; a `build` that forgot to inject it would leave the
    /// permissive default in place with every gateway test still green.
    #[tokio::test]
    async fn build_wires_the_gateway_launch_option_vocabulary() {
        let dir = tempfile::tempdir().unwrap();
        let interactor = build(&test_config(&dir), NullCommsLog::arc())
            .await
            .unwrap();
        let dangerous = |provider, name: &str, value: Option<&str>| {
            interactor.is_launch_option_pair_dangerous(provider, name, value)
        };

        assert!(dangerous(
            AgentProvider::Claude,
            "--dangerously-skip-permissions",
            None
        ));
        assert!(dangerous(
            AgentProvider::Codex,
            "sandbox",
            Some("danger-full-access")
        ));
        // The benign neighbours of both, so the policy is not simply "yes".
        assert!(!dangerous(AgentProvider::Claude, "--model", Some("opus")));
        assert!(!dangerous(
            AgentProvider::Codex,
            "sandbox",
            Some("read-only")
        ));
        // And a Claude flag is read in Claude's vocabulary alone: the same text
        // means nothing to Codex.
        assert!(!dangerous(
            AgentProvider::Codex,
            "--dangerously-skip-permissions",
            None
        ));

        // Cardinality goes through the same port: each provider's default and
        // its exception.
        let cardinality =
            |provider, name: &str| interactor.launch_option_cardinality(provider, name);
        assert_eq!(
            cardinality(AgentProvider::Claude, "--model"),
            delta_usecase::LaunchOptionCardinality::Single
        );
        assert_eq!(
            cardinality(AgentProvider::Claude, "--plugin-dir"),
            delta_usecase::LaunchOptionCardinality::Multiple
        );
        assert_eq!(
            cardinality(AgentProvider::Codex, "config"),
            delta_usecase::LaunchOptionCardinality::Multiple
        );
    }

    /// [`build`] materializes every declared preset, so a shipped launch option
    /// is in the registry before the browser has asked for anything — and a
    /// second boot against the same file leaves the same rows, ids included.
    ///
    /// This is what makes the shipped rows come back by themselves after a
    /// `make reset`, and the ids stable across an ordinary restart.
    #[tokio::test]
    async fn build_materializes_the_declared_launch_option_catalog() {
        use delta_usecase::LaunchOptionStore;

        let dir = tempfile::tempdir().unwrap();
        let config = test_config(&dir);

        build(&config, NullCommsLog::arc()).await.unwrap();
        let first = SqliteStore::open(&database(&config))
            .unwrap()
            .list_launch_options()
            .await
            .unwrap();

        let declared = all_launch_option_presets();
        assert_eq!(first.len(), declared.len());
        for preset in &declared {
            let row = first
                .iter()
                .find(|row| row.builtin_key.as_deref() == Some(preset.key))
                .unwrap_or_else(|| panic!("`{}` was not materialized", preset.key));
            assert_eq!(row.label.as_deref(), Some(preset.label));
            assert_eq!(row.name, preset.name);
            assert_eq!(row.value.as_deref(), preset.value);
            assert_eq!(row.provider, preset.provider);
            assert!(!row.default_enabled, "offered, not imposed");
        }

        // A second boot is a no-op, ids included.
        build(&config, NullCommsLog::arc()).await.unwrap();
        let second = SqliteStore::open(&database(&config))
            .unwrap()
            .list_launch_options()
            .await
            .unwrap();
        assert_eq!(first, second);
    }

    /// The boot-time send reconcile is wired into [`build`] itself, not just
    /// available on the store: a row a previous process left `dispatched` is
    /// `queued` **and marked restored** once `build` has run against the same
    /// database file. (The store-level sweep semantics are pinned in
    /// `delta-sqlite`; this pins the composition root actually invoking it at
    /// startup — the sweep being skipped would reintroduce the restart zombie
    /// while every store-level test stayed green.)
    #[tokio::test]
    async fn build_restores_dispatched_sends_left_by_a_previous_process() {
        use delta_model::SendStatus;
        use delta_usecase::{NewSession, SendStore, SessionRecordStore};

        let dir = tempfile::tempdir().unwrap();
        let config = test_config(&dir);
        let path_str = database(&config);

        // The "previous process": register a session, leave one send
        // `dispatched` (what `enqueue_send` writes), and drop the connection.
        let stale_id = {
            let store = SqliteStore::open(&path_str).unwrap();
            let (session, main) = store
                .register_session(NewSession {
                    id: "sess-1".into(),
                    cwd: "/work".into(),
                    transcript_path: "/tmp/t.jsonl".into(),
                    branch_at_launch: None,
                    repo_root: None,
                    repository_display_name: None,
                })
                .await
                .unwrap();
            let stale = store
                .enqueue_send(&session.id, main, None, "stale prompt", None)
                .await
                .unwrap();
            assert_eq!(stale.status, SendStatus::Dispatched);
            stale.id
        };

        // The next process boots against the same file. The returned
        // interactor is dropped at the end of the statement, releasing its
        // connection before the verification re-open below.
        build(&config, NullCommsLog::arc()).await.unwrap();

        let store = SqliteStore::open(&path_str).unwrap();
        let stale = store.send(stale_id).await.unwrap().unwrap();
        assert_eq!(
            stale.status,
            SendStatus::Queued,
            "boot returns the orphaned dispatched row to queued"
        );
        assert!(
            stale.held_at.is_some(),
            "the restored marker is set, so the row awaits an explicit release"
        );
    }
}
