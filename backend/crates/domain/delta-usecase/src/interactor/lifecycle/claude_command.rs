//! The argv a Claude pane is launched with: Delta's own flags, the session's
//! board credential, then the launch's own arguments — and the credential
//! issued again to a Claude pane that outlived the server which launched it.

use delta_model::{AgentProvider, Session, SessionId};

use crate::error::Result;
use crate::interactor::InteractorCore;
use crate::ports::BoardCredential;
use crate::PaneToken;

use super::SETTINGS_FLAG;

/// The `--plugin-dir` flag passed to `claude` to load Delta's board plugin
/// (the board skill and the `delta-board` command) for this session only.
const PLUGIN_DIR_FLAG: &str = "--plugin-dir";

/// The command that starts `claude` with the credentials variable set.
///
/// One settings file serves every session, so its `env` cannot carry a
/// per-session path; the pane's own environment does. The variable holds a
/// path, not a secret, so it may sit on the command line.
const ENV_COMMAND: &str = "env";

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G> {
    /// The argv that launches `claude` for `session` in `workdir`, in the tmux
    /// session `pane_token`, with `args` (`--session-id …` or `--resume …`,
    /// the user's launch options, a first prompt) after Delta's own flags.
    ///
    /// When a [board credential issuer](Self::board_credentials) is wired,
    /// this issues the launch its credential first — minting the session's
    /// token and writing its credentials file — and the argv becomes
    /// `env <VAR>=<file> claude --settings <file> --plugin-dir <dir> <args>`.
    /// A failure to issue it is returned, so the caller fails the launch before
    /// any pane exists. Without an issuer the argv is
    /// `claude --settings <file> <args>`.
    pub(in crate::interactor) fn claude_command(
        &self,
        session: &SessionId,
        pane_token: &PaneToken,
        workdir: &str,
        args: &[String],
    ) -> Result<Vec<String>> {
        let credential = match &self.board_credentials {
            Some(issuer) => Some(issuer.issue(session, pane_token.as_str(), workdir)?),
            None => None,
        };
        Ok(compose(
            &self.launch.claude_bin,
            &self.session_settings_path,
            credential.as_ref(),
            args,
        ))
    }
}

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G> {
    /// Issue `session` its board credential again, for the pane `pane_token`
    /// Delta adopts rather than launches: one that survived a restart of the
    /// server.
    ///
    /// The tokens of the server that launched the pane died with it, and the
    /// new server removed its credentials file at start, so without this the
    /// pane's board command fails until the session is closed and reopened.
    /// The pane's environment was fixed at launch, so the file must land at the
    /// path its `DELTA_BOARD_CREDENTIALS` already names. It does: the issuer
    /// names the file by the server's port and the session id alone, and boot
    /// ends a surviving pane whose server could not get its previous port back
    /// instead of keeping it (see the `adopt_pane` module). The one pane kept
    /// across a port move is one boot could not probe and a later send adopted
    /// with its hooks marked unreachable; its board command, like its hooks,
    /// still calls the old port.
    ///
    /// Only a session Delta gives a credential at launch gets one here (see
    /// [`issues_board_credential`]); for any other session, and when no issuer
    /// is wired, this does nothing. A failure to issue is returned.
    pub(in crate::interactor) fn reissue_board_credential(
        &self,
        session: &Session,
        pane_token: &PaneToken,
    ) -> Result<()> {
        if !issues_board_credential(session.provider) {
            return Ok(());
        }
        if let Some(issuer) = &self.board_credentials {
            issuer.issue(&session.id, pane_token.as_str(), &session.cwd)?;
        }
        Ok(())
    }
}

/// Whether Delta issues a board credential to `provider`'s sessions: those it
/// launches in a pane through [`InteractorCore::claude_command`], which the
/// launch dispatch reserves for [`AgentProvider::Claude`]. Every other
/// provider is adapter-backed and is started without one.
fn issues_board_credential(provider: AgentProvider) -> bool {
    provider == AgentProvider::Claude
}

/// Lay out the `claude` argv; see [`InteractorCore::claude_command`].
fn compose(
    claude_bin: &str,
    settings_path: &str,
    credential: Option<&BoardCredential>,
    args: &[String],
) -> Vec<String> {
    let mut command = Vec::with_capacity(args.len() + 7);
    if let Some(credential) = credential {
        command.push(ENV_COMMAND.to_owned());
        command.push(format!(
            "{}={}",
            credential.credentials_var, credential.credentials_path
        ));
    }
    command.push(claude_bin.to_owned());
    command.push(SETTINGS_FLAG.to_owned());
    command.push(settings_path.to_owned());
    if let Some(credential) = credential {
        command.push(PLUGIN_DIR_FLAG.to_owned());
        command.push(credential.plugin_dir.clone());
    }
    command.extend(args.iter().cloned());
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args() -> Vec<String> {
        vec!["--resume".to_owned(), "sess-1".to_owned()]
    }

    #[test]
    fn without_a_credential_claude_starts_directly() {
        assert_eq!(
            compose("claude", "/run/settings.json", None, &args()),
            [
                "claude",
                "--settings",
                "/run/settings.json",
                "--resume",
                "sess-1"
            ],
        );
    }

    #[test]
    fn a_credential_sets_the_variable_and_adds_the_plugin_dir() {
        let credential = BoardCredential {
            plugin_dir: "/data/board-plugin".to_owned(),
            credentials_var: "DELTA_BOARD_CREDENTIALS".to_owned(),
            credentials_path: "/data/board-credentials/sess-1.json".to_owned(),
        };
        assert_eq!(
            compose("claude", "/run/settings.json", Some(&credential), &args()),
            [
                "env",
                "DELTA_BOARD_CREDENTIALS=/data/board-credentials/sess-1.json",
                "claude",
                "--settings",
                "/run/settings.json",
                "--plugin-dir",
                "/data/board-plugin",
                "--resume",
                "sess-1",
            ],
        );
    }
}
