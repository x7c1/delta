//! The clone job: fetch a repository into Delta's home for the sessions
//! started from `owner/repo` that wait for it
//! ([`InteractorCore::clone_for_session`]).
//!
//! The shape of the operation:
//!
//! 1. The destination is `<home>/repos/<owner>/<repo>`, the path
//!    [`InteractorCore::locate_delta_clone`] resolved.
//! 2. The clone itself is assembled in a **temporary sibling** directory beside
//!    the destination and renamed onto it on success. A rename within one
//!    directory is atomic, so the destination never exists half-cloned: it
//!    either is not there or is a finished clone. On failure the temporary
//!    directory is removed.
//! 3. The work runs on a spawned task, because a clone takes far longer than a
//!    request should. The sessions that wait for it — those that launch once
//!    the clone is ready — are each told of the outcome on their own mailbox,
//!    and of the progress on the event seam.
//!
//! The job registry ([`CloneJobs`]) is in-memory and keyed by destination path.
//! A second session started from the same repository **joins** the running
//! job instead of starting a second `gh` process on the same directory, and the
//! job is stopped, its temporary directory removed, when the last of its
//! sessions stops waiting. It is deliberately not persisted — a server restart
//! forgets in-flight jobs, and the stale temporary directory such a death
//! leaves behind is removed when the next job for that destination starts.
//!
//! The job never touches a session itself: it holds no lock a session takes,
//! and only posts to the mailboxes of the sessions that wait for it.

mod job;
mod jobs;

use std::path::Path;
use std::sync::Arc;

use delta_model::SessionId;
use tokio::sync::mpsc;

use crate::interactor::session_actor::input::SessionInput;
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::RepositoryRef;

use job::CloneJob;
use jobs::Claim;
pub(in crate::interactor) use jobs::{CloneJobs, CloneWaiter};

/// Prefix of the temporary directory a clone is assembled in before being
/// renamed onto its destination: `<TEMP_PREFIX><repo>`, a sibling of the
/// destination.
///
/// A sibling of the destination rather than a system temp dir, and
/// deterministic rather than randomised, for two reasons: the rename onto the
/// destination has to stay within one filesystem to be atomic, and a fixed name
/// is what lets the next job identify — and remove — the leftovers of a job
/// whose server process died mid-clone.
///
/// The `+` is what marks a clone in progress ([`is_clone_in_progress`]): no
/// GitHub owner or repository name holds one, so no finished clone, whatever
/// its name (an organization's `.github` included), is ever taken for one.
/// The leading dot only keeps it out of a plain `ls`.
const TEMP_PREFIX: &str = ".delta-clone+";

/// The prefix an earlier version of Delta assembled its clones under. A
/// directory it left (its server died mid-clone) is still recognised as a
/// clone in progress, and removed by the next job for its destination.
///
/// Unlike [`TEMP_PREFIX`], a GitHub name can take this one, so a `repository`
/// send refuses a name that starts with it rather than have the clone ignored
/// as unfinished.
pub(in crate::interactor) const LEGACY_TEMP_PREFIX: &str = ".delta-clone-tmp-";

/// Whether the directory entry `name` is a clone still being assembled (under
/// [`TEMP_PREFIX`], or an earlier version's [`LEGACY_TEMP_PREFIX`]) rather than
/// a finished clone — which the repository scans leave out, and nothing
/// treats as one of Delta's clones.
pub(in crate::interactor) fn is_clone_in_progress(name: &str) -> bool {
    name.starts_with(TEMP_PREFIX) || name.starts_with(LEGACY_TEMP_PREFIX)
}

/// What a clone job clones, and where its destination's directory is.
struct CloneTarget<'a> {
    repo_owner: &'a str,
    repo_name: &'a str,
    /// The directory the destination sits in: `<home>/repos/<owner>`.
    owner_dir: &'a str,
}

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Start cloning `repository` into Delta's home, at `destination` (the
    /// path [`Self::locate_delta_clone`] resolved), for the session
    /// `session_id` to launch in once it is there — or join the job already
    /// cloning it, when another session waits for the same repository.
    ///
    /// The outcome reaches the session as a
    /// [`SessionInput::CloneFinished`] on `mailbox`, and the clone's progress
    /// as [`crate::ports::SessionEvent::PreparationProgress`] on the event
    /// seam. A session that stops waiting calls [`CloneJobs::leave`], which
    /// stops the job when no other session waits for it.
    pub(in crate::interactor) fn clone_for_session(
        &self,
        repository: &RepositoryRef,
        destination: &str,
        session_id: &SessionId,
        mailbox: mpsc::WeakUnboundedSender<SessionInput>,
    ) {
        let waiter = CloneWaiter {
            session_id: session_id.clone(),
            mailbox,
        };
        match self.clone_jobs.claim(destination, waiter) {
            Claim::Start(stopped) => {
                let owner_dir = Path::new(destination)
                    .parent()
                    .map(|dir| dir.to_string_lossy().into_owned())
                    .unwrap_or_default();
                self.spawn_clone_job(
                    CloneTarget {
                        repo_owner: &repository.owner,
                        repo_name: &repository.name,
                        owner_dir: &owner_dir,
                    },
                    destination.to_owned(),
                    stopped,
                );
            }
            Claim::Joined => tracing::info!(
                destination,
                session_id = %session_id,
                "another session is already waiting for this clone; joining it"
            ),
        }
    }

    /// Spawn the job cloning `target` into `destination`, a child of its
    /// owner's directory, assembled in a temporary sibling.
    fn spawn_clone_job(
        &self,
        target: CloneTarget<'_>,
        destination: String,
        stopped: tokio::sync::oneshot::Receiver<()>,
    ) {
        let CloneTarget {
            repo_owner,
            repo_name,
            owner_dir,
        } = target;
        let job = CloneJob {
            gh_cli: Arc::clone(&self.gh_cli),
            jobs: self.clone_jobs.clone(),
            event_sink: self.event_sink.clone(),
            repo_owner: repo_owner.to_owned(),
            repo_name: repo_name.to_owned(),
            owner_dir: owner_dir.to_owned(),
            temp: join(owner_dir, &format!("{TEMP_PREFIX}{repo_name}")),
            legacy_temp: join(owner_dir, &format!("{LEGACY_TEMP_PREFIX}{repo_name}")),
            destination,
        };
        tokio::spawn(job::run(job, stopped));
    }
}

/// Whether anything is at `path`: a dangling symlink or a plain file counts as
/// much as a directory, so this stats the link itself rather than its target.
async fn path_exists(path: &str) -> bool {
    tokio::fs::symlink_metadata(path).await.is_ok()
}

/// Remove `path` and everything under it, treating "it was not there" as
/// success. Any other I/O error is reported, because silently continuing would
/// hand `gh` a directory it will refuse.
async fn remove_dir_all_if_present(path: &str) -> std::io::Result<()> {
    match tokio::fs::remove_dir_all(path).await {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        // A plain file (or symlink) sitting where the temporary directory goes
        // is not a directory tree, so `remove_dir_all` refuses it. Remove it as
        // a file instead: either way the path has to be free.
        Err(_) => match tokio::fs::remove_file(path).await {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err),
        },
    }
}

/// Join `segment` onto `root` as a single path component.
///
/// Trailing slashes on `root` are trimmed first so a bare `/` root yields
/// `/<segment>` rather than `//<segment>`.
fn join(root: &str, segment: &str) -> String {
    format!("{}/{segment}", root.trim_end_matches('/'))
}
