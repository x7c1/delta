use crate::{Config, DEFAULT_IDENTIFIER};

/// A configuration whose data directory is `dir`.
pub(crate) fn test_config(dir: &tempfile::TempDir) -> Config {
    Config {
        identifier: DEFAULT_IDENTIFIER.into(),
        data_dir: dir.path().to_string_lossy().into_owned(),
        home: dir.path().join("home").to_string_lossy().into_owned(),
        worktree_base: "/tmp/delta-worktrees".into(),
        tmux_socket: DEFAULT_IDENTIFIER.into(),
        auth_token: "test-token".into(),
        hook_secret: "test-hook-secret".into(),
        hook_secret_from_env: false,
        transcript_root: "/tmp".into(),
        port: 7878,
        hook_endpoint_change: crate::HookEndpointChange::Unchanged,
        launch: delta_usecase::LaunchConfig::default(),
        child_env: Vec::new(),
        release_feed_url: None,
        launcher: delta_usecase::Launcher::Cli,
        build_origin: delta_usecase::BuildOrigin::Local,
    }
}
