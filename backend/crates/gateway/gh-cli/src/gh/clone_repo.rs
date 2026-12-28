//! [`Gh::clone_with_progress`]: the `gh repo clone` behind
//! [`GhCli::clone_repo`](delta_usecase::GhCli::clone_repo), reading git's
//! progress off its stderr and ending its whole process group when the clone
//! is stopped.

use std::process::Stdio;

use tokio::io::AsyncReadExt;

use delta_usecase::CloneProgress;

use crate::clone_progress::parse_progress;
use crate::error::Error;

use super::Gh;

impl Gh {
    /// Clone `owner/name` into `destination`, handing each progress line git
    /// reports to `progress`.
    pub(super) async fn clone_with_progress(
        &self,
        owner: &str,
        name: &str,
        destination: &str,
        progress: &(dyn Fn(CloneProgress) + Send + Sync),
    ) -> delta_usecase::Result<()> {
        // `gh repo clone <owner>/<name> <dir> -- --progress` rather than `git
        // clone <url>`: gh resolves the host and supplies the authenticated
        // credentials, so a private repository the account can see clones
        // without Delta ever handling a token. Everything after `--` is handed
        // to `git clone`, and `--progress` makes git report progress although
        // its stderr is a pipe. The slug and `destination` are positional, so
        // neither may begin with `-`: the domain layer refuses such an
        // owner/name before it gets here, and `destination` is an absolute
        // path.
        let slug = format!("{owner}/{name}");
        let mut command = self.gh(&["repo", "clone", &slug, destination, "--", "--progress"]);
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            // Its own process group, so stopping the clone ends the `git` gh
            // started as well as gh (see `ProcessGroupGuard`).
            .process_group(0);
        let mut child = command.spawn().map_err(Error::from)?;
        let guard = ProcessGroupGuard(child.id());
        let mut stderr = child.stderr.take().expect("the clone's stderr is piped");

        // git separates progress updates with `\r` and lines with `\n`; read
        // both as segment ends. What is not progress is kept for the error.
        let mut diagnostics = Vec::new();
        let mut segment = Vec::new();
        let mut buffer = [0u8; 4096];
        loop {
            let read = stderr.read(&mut buffer).await.map_err(Error::from)?;
            if read == 0 {
                break;
            }
            for &byte in &buffer[..read] {
                if byte == b'\r' || byte == b'\n' {
                    take_segment(&mut segment, &mut diagnostics, progress);
                } else {
                    segment.push(byte);
                }
            }
        }
        take_segment(&mut segment, &mut diagnostics, progress);

        let status = child.wait().await.map_err(Error::from)?;
        guard.disarm();
        if !status.success() {
            return Err(Error::Command {
                command: format!("gh repo clone {slug}"),
                status: status.to_string(),
                stderr: diagnostics.join("\n"),
            }
            .into());
        }
        Ok(())
    }
}

/// Hand one finished stderr segment to `progress` when it is a progress
/// line, or keep it in `diagnostics` when it is not.
fn take_segment(
    segment: &mut Vec<u8>,
    diagnostics: &mut Vec<String>,
    progress: &(dyn Fn(CloneProgress) + Send + Sync),
) {
    let line = String::from_utf8_lossy(segment).trim().to_owned();
    segment.clear();
    if line.is_empty() {
        return;
    }
    match parse_progress(&line) {
        Some(report) => progress(report),
        None => diagnostics.push(line),
    }
}

/// Ends the process group of a running clone when dropped before the clone
/// finished — the use case stopping a clone nobody waits for any more.
///
/// `kill_on_drop` ends `gh` alone; the `git` it started would go on writing
/// into the directory the use case is about to remove. Killing the group
/// ends both.
struct ProcessGroupGuard(Option<u32>);

impl ProcessGroupGuard {
    /// The clone ended on its own: there is nothing left to kill.
    fn disarm(mut self) {
        self.0 = None;
    }
}

impl Drop for ProcessGroupGuard {
    fn drop(&mut self) {
        let Some(pid) = self.0.and_then(|pid| libc::pid_t::try_from(pid).ok()) else {
            return;
        };
        // SAFETY: `kill` has no memory-safety preconditions. The group is the
        // one `process_group(0)` gave the clone, led by the `gh` this guard
        // was made for, which has not been reaped yet (`wait` never returned),
        // so its id cannot have been reused.
        let killed = unsafe { libc::kill(-pid, libc::SIGKILL) };
        if killed != 0 {
            tracing::debug!(
                pid,
                error = %std::io::Error::last_os_error(),
                "could not end the process group of a stopped clone"
            );
        }
    }
}
