//! What a launch needs to give a Claude session the board command.

/// A session's board credential, issued for one launch: the plugin directory
/// that installs the board command and its skill, and the environment variable
/// that points the command at the session's credentials file.
///
/// Holds paths only. The token itself stays in the credentials file, so
/// nothing secret reaches the pane's command line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardCredential {
    /// The plugin directory passed to `claude --plugin-dir`.
    pub plugin_dir: String,
    /// The name of the environment variable the board command reads the
    /// credentials file's path from.
    pub credentials_var: String,
    /// The session's credentials file.
    pub credentials_path: String,
}
