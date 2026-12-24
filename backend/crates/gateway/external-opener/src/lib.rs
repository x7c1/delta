//! Subprocess-backed [`ExternalOpener`] for launching editors and IDEs.
//!
//! [`SystemOpener`] spawns the target command with the given arguments as a
//! *detached* child (the parent does not wait for it to exit) using
//! [`tokio::process::Command`]. It never invokes a shell: the command name
//! and each argument are passed verbatim, so no metacharacter in a
//! user-supplied path is ever interpreted. Keeping the path from being read
//! as one of the command's own options is the caller's part: the interactor
//! passes `--` before it.
//!
//! A missing binary on `PATH` maps to
//! [`delta_usecase::Error::ExternalOpenerCommandNotFound`] so the browser
//! can render a specific "the tool is not installed" message rather than a
//! generic failure. Any other spawn failure — fork error, permission
//! denied — maps to [`delta_usecase::Error::ExternalOpenerSpawnFailed`].

use std::io::ErrorKind;
use std::time::Duration;

use async_trait::async_trait;
use tokio::process::{Child, Command};

use delta_usecase::{Error, ExternalOpener, Result};

/// How long [`SystemOpener::open_watched`] waits for the command to give up.
const WATCH: Duration = Duration::from_secs(2);

/// The default [`ExternalOpener`] implementation, backed by
/// [`tokio::process::Command`].
///
/// Cheap to clone; a single instance can serve every request on the server.
#[derive(Debug, Clone)]
pub struct SystemOpener {
    /// Environment variables set on every command it opens, on top of the
    /// inherited environment (the server configuration's `child_env`). A bare
    /// command name is also looked up on this `PATH` when it carries one.
    env: Vec<(String, String)>,
}

impl SystemOpener {
    /// Construct a new [`SystemOpener`] that opens every command with `env`
    /// set.
    pub fn new(env: Vec<(String, String)>) -> Self {
        Self { env }
    }

    /// The command `<command> <args>`, with [`Self::env`] set and its stdio
    /// suppressed.
    fn command(&self, command: &str, args: &[String]) -> Command {
        let mut cmd = Command::new(command);
        cmd.args(args)
            .envs(self.env.iter().map(|(name, value)| (name, value)));
        // Suppress the child's stdio: it inherits from the server otherwise,
        // and a chatty editor would end up scribbling into the server's
        // stdout/stderr. This is a fire-and-forget spawn — nothing in the
        // parent needs its output.
        cmd.stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        cmd
    }

    fn spawn(&self, command: &str, args: &[String]) -> Result<Child> {
        match self.command(command, args).spawn() {
            Ok(child) => {
                tracing::info!(
                    command = command,
                    args = ?args,
                    "external opener: spawned"
                );
                Ok(child)
            }
            Err(err) if err.kind() == ErrorKind::NotFound => Err(
                Error::ExternalOpenerCommandNotFound(format!("{command}: {err}")),
            ),
            Err(err) => Err(Error::ExternalOpenerSpawnFailed(format!(
                "{command}: {err}"
            ))),
        }
    }
}

#[async_trait]
impl ExternalOpener for SystemOpener {
    async fn open(&self, command: &str, args: Vec<String>) -> Result<()> {
        // Never wait for the child: the editor's lifetime is independent of
        // the browser click that launched it. `.spawn()` returns immediately
        // once the fork/exec has taken (or has irrecoverably failed);
        // dropping the returned `Child` detaches the process — we do not
        // want to inherit its zombie either, so `kill_on_drop(false)` is the
        // default and stays that way.
        self.spawn(command, &args).map(drop)
    }

    async fn open_watched(&self, command: &str, args: Vec<String>) -> Result<()> {
        let mut child = self.spawn(command, &args)?;
        // Past the wait the child is dropped, and so detached, as in `open`.
        match tokio::time::timeout(WATCH, child.wait()).await {
            Ok(Ok(status)) if !status.success() => Err(Error::ExternalOpenerSpawnFailed(format!(
                "{command}: {status}"
            ))),
            Ok(Err(err)) => Err(Error::ExternalOpenerSpawnFailed(format!(
                "{command}: {err}"
            ))),
            Ok(Ok(_)) | Err(_) => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A missing binary maps to `ExternalOpenerCommandNotFound` with a
    /// message that names the command.
    #[tokio::test]
    async fn missing_binary_reports_command_not_found() {
        let opener = SystemOpener::new(Vec::new());
        // A binary name that cannot exist on any host — extra-uncommon prefix
        // so no test host has a real installation to collide with.
        let err = opener
            .open(
                "delta-nonexistent-tool-xyz",
                vec!["/tmp/anywhere".to_owned()],
            )
            .await
            .expect_err("the binary does not exist, so the spawn must fail");

        match err {
            Error::ExternalOpenerCommandNotFound(msg) => {
                assert!(
                    msg.contains("delta-nonexistent-tool-xyz"),
                    "the message must name the missing command, got: {msg}"
                );
            }
            other => panic!("expected ExternalOpenerCommandNotFound, got {other:?}"),
        }
    }

    #[test]
    fn the_opened_command_carries_the_given_environment() {
        let opener = SystemOpener::new(vec![("LANG".to_owned(), "en_US.UTF-8".to_owned())]);

        let command = opener.command("code", &["/work".to_owned()]);

        let envs: Vec<_> = command.as_std().get_envs().collect();
        assert_eq!(envs, [("LANG".as_ref(), Some("en_US.UTF-8".as_ref()))]);
    }

    /// The arguments reach the command verbatim and in order, so the `--` the
    /// interactor puts before a path still ends the command's option parsing.
    #[test]
    fn the_opened_command_carries_its_arguments_verbatim() {
        let opener = SystemOpener::new(Vec::new());

        let command = opener.command("code", &["--".to_owned(), "/work dir".to_owned()]);

        let args: Vec<_> = command.as_std().get_args().collect();
        assert_eq!(args, ["--", "/work dir"]);
    }

    /// A binary that exists spawns without waiting on the child.
    #[tokio::test]
    async fn true_binary_spawns_and_returns_ok() {
        // `true` is universally available on both Linux and macOS and exits
        // instantly, so this is a robust smoke test for the happy path.
        let opener = SystemOpener::new(Vec::new());
        opener
            .open("true", vec![])
            .await
            .expect("`true` is available on every supported platform");
    }

    #[tokio::test]
    async fn a_watched_command_reports_that_it_gave_up() {
        let opener = SystemOpener::new(Vec::new());
        let err = opener.open_watched("false", vec![]).await.unwrap_err();
        assert!(matches!(err, Error::ExternalOpenerSpawnFailed(_)));
        opener.open_watched("true", vec![]).await.unwrap();
    }

    #[tokio::test]
    async fn a_watched_command_that_stays_is_left_running() {
        let opener = SystemOpener::new(Vec::new());
        opener
            .open_watched("sleep", vec!["3".to_owned()])
            .await
            .unwrap();
    }
}
