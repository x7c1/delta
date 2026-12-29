//! `clone_repository`: fetch a repository the user has no local clone of into
//! one of their registered clone roots.
//!
//! The PR tab lists pull requests from every repository the account can see,
//! including ones that exist nowhere on this machine. Those rows used to be a
//! dead end; this use case is the unblock — Delta already knows `gh` is
//! authenticated (the PR tab is gated on it) and the clone roots already say
//! where clones belong, so "clone it for me" needs no new information.
//!
//! The shape of the operation:
//!
//! 1. `clone_root` must be one of the registered roots. An unregistered
//!    directory is refused ([`Error::CloneRootNotRegistered`]) before anything
//!    happens: Delta writes clones only where the user said clones go.
//! 2. The destination is exactly `<clone_root>/<repo_name>` — no fallback
//!    naming. An existing path there is refused
//!    ([`Error::CloneDestinationExists`]) rather than merged into or renamed
//!    around.
//! 3. The clone itself is assembled in a **temporary sibling** directory inside
//!    the same root and renamed onto the destination on success. A rename within
//!    one directory is atomic, so the destination never exists half-cloned: it
//!    either is not there or is a finished clone. On failure the temporary
//!    directory is removed.
//! 4. The work runs on a spawned task and announces itself on the event seam,
//!    because a clone takes far longer than a request should. The caller gets
//!    `Ok(())` (the transport answers `202`) as soon as the job is claimed.
//!
//! The job registry ([`CloneJobs`]) is in-memory and keyed by destination path.
//! It exists for one reason: a second request for a destination that is already
//! being cloned **joins** the running job instead of starting a second `gh`
//! process on the same directory. It is deliberately not persisted — a server
//! restart forgets in-flight jobs, and the stale temporary directory such a
//! death leaves behind is removed when the next job for that destination starts.
//!
//! The same job machinery clones a repository into Delta's home for a session
//! started from `owner/repo` ([`InteractorCore::clone_for_session`]): the
//! destination is `<home>/repos/<owner>/<repo>` and the temporary sibling sits
//! beside it. There the job also has *waiters* — the sessions that launch once
//! the clone is ready, each told of the outcome on its own mailbox and of the
//! progress on the event seam — and it is stopped, its temporary directory
//! removed, when the last of them stops waiting. A job a request asked for is
//! never stopped that way: the request asked for the clone itself.
//!
//! The job never touches a session itself: it holds no lock a session takes,
//! and only posts to the mailboxes of the sessions that wait for it.

mod job;
mod jobs;

use std::path::Path;
use std::sync::Arc;

use delta_model::SessionId;
use tokio::sync::mpsc;

use crate::error::{Error, Result};
use crate::interactor::session_actor::input::SessionInput;
use crate::interactor::InteractorCore;
use crate::ports::{GitWorktree, SessionStore, TmuxDriver, Transcript, Workspace};
use crate::RepositoryRef;

use job::CloneJob;
use jobs::{Claim, Requester};
pub(in crate::interactor) use jobs::{CloneJobs, CloneWaiter};

/// Prefix of the temporary directory a clone is assembled in before being
/// renamed onto its destination: `<TEMP_PREFIX><repo>`, a sibling of the
/// destination.
///
/// A sibling *inside the clone root* rather than a system temp dir, and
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
    /// The directory the destination sits in.
    clone_root: &'a str,
    /// See [`CloneJob::accept_existing`].
    accept_existing: bool,
}

impl<T, X, S, W, G> InteractorCore<T, X, S, W, G>
where
    T: TmuxDriver,
    X: Transcript,
    S: SessionStore,
    W: Workspace,
    G: GitWorktree,
{
    /// Start cloning `repo_owner/repo_name` into `clone_root`, or join the job
    /// already cloning into the same destination.
    ///
    /// Returns as soon as the request is accepted — the clone itself runs on a
    /// spawned task and reports through
    /// [`SessionEvent::RepositoryCloneCompleted`](crate::ports::SessionEvent::RepositoryCloneCompleted) /
    /// [`SessionEvent::RepositoryCloneFailed`](crate::ports::SessionEvent::RepositoryCloneFailed). Rejections happen here, before
    /// any job exists: an unregistered `clone_root`
    /// ([`Error::CloneRootNotRegistered`]), an owner/name that cannot be part of
    /// a path ([`Error::InvalidRepositoryRef`]), or an existing destination
    /// ([`Error::CloneDestinationExists`]).
    pub async fn clone_repository(
        &self,
        repo_owner: &str,
        repo_name: &str,
        clone_root: &str,
    ) -> Result<()> {
        check_path_segment(repo_owner)?;
        check_path_segment(repo_name)?;

        let registered = self
            .store
            .list_clone_roots()
            .await?
            .into_iter()
            .any(|root| root.path == clone_root);
        if !registered {
            return Err(Error::CloneRootNotRegistered(clone_root.to_owned()));
        }

        let destination = join(clone_root, repo_name);
        if path_exists(&destination).await {
            return Err(Error::CloneDestinationExists(destination));
        }

        let stopped = match self.clone_jobs.claim(&destination, Requester::Request) {
            Claim::Start(stopped) => stopped,
            // Joining, not starting: the running job's event answers this
            // request too. This is the double-click and the two-tabs case, and
            // the reason the registry exists at all.
            Claim::Joined => {
                tracing::info!(
                    destination,
                    "a clone job for this destination is already running; joining it"
                );
                return Ok(());
            }
        };

        self.spawn_clone_job(
            CloneTarget {
                repo_owner,
                repo_name,
                clone_root,
                accept_existing: false,
            },
            destination,
            stopped,
        );
        Ok(())
    }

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
        match self
            .clone_jobs
            .claim(destination, Requester::Session(waiter))
        {
            Claim::Start(stopped) => {
                let owner_dir = Path::new(destination)
                    .parent()
                    .map(|dir| dir.to_string_lossy().into_owned())
                    .unwrap_or_default();
                self.spawn_clone_job(
                    CloneTarget {
                        repo_owner: &repository.owner,
                        repo_name: &repository.name,
                        clone_root: &owner_dir,
                        accept_existing: true,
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
    /// clone root, assembled in a temporary sibling.
    fn spawn_clone_job(
        &self,
        target: CloneTarget<'_>,
        destination: String,
        stopped: tokio::sync::oneshot::Receiver<()>,
    ) {
        let CloneTarget {
            repo_owner,
            repo_name,
            clone_root,
            accept_existing,
        } = target;
        let job = CloneJob {
            gh_cli: Arc::clone(&self.gh_cli),
            jobs: self.clone_jobs.clone(),
            event_sink: self.event_sink.clone(),
            repo_owner: repo_owner.to_owned(),
            repo_name: repo_name.to_owned(),
            clone_root: clone_root.to_owned(),
            temp: join(clone_root, &format!("{TEMP_PREFIX}{repo_name}")),
            legacy_temp: join(clone_root, &format!("{LEGACY_TEMP_PREFIX}{repo_name}")),
            destination,
            accept_existing,
        };
        tokio::spawn(job::run(job, stopped));
    }
}

/// Whether `path` exists, following the same "anything at this path counts"
/// rule the destination check needs: a dangling symlink or a plain file at the
/// destination is just as much a reason to refuse as a directory, so this stats
/// the link itself rather than its target.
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
/// `/<segment>` rather than `//<segment>`; the registration endpoint already
/// canonicalises stored roots the same way.
fn join(root: &str, segment: &str) -> String {
    format!("{}/{segment}", root.trim_end_matches('/'))
}

/// Reject an owner or repository name that cannot be one path component.
///
/// The destination is built by joining the repository name onto a clone root, so
/// a name containing `/`, a `..` component, or a NUL would let a request write
/// outside the root it named. A leading `-` is refused too: the slug reaches
/// `gh repo clone` as a positional argument, so `-x`/`--flag` could be parsed as
/// an option (argument injection) — the `--` separator at the call site is the
/// belt, this is the suspenders. The API surface never produces one (these come
/// from `gh`'s own PR rows), which is exactly why the check belongs here rather
/// than in the transport: it holds for every caller, including a future one.
fn check_path_segment(segment: &str) -> Result<()> {
    let invalid = segment.is_empty()
        || segment == "."
        || segment == ".."
        || segment.starts_with('-')
        || segment.contains('/')
        || segment.contains('\\')
        || segment.contains('\0');
    if invalid {
        return Err(Error::InvalidRepositoryRef(segment.to_owned()));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
