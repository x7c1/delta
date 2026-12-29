//! One clone job: clone into a temporary sibling, rename it onto the
//! destination, and tell whoever asked.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use delta_model::SessionId;
use tokio::sync::oneshot;

use super::jobs::CloneJobs;
use super::remove_dir_all_if_present;
use crate::interactor::session_actor::input::SessionInput;
use crate::ports::{AsyncEventSink, CloneProgress, GhCli, SessionEvent};

/// The least time between two progress events for one clone. git reports
/// progress many times a second; a waiting session's screen needs a few.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);

/// Everything one clone job needs, owned outright so the job can outlive the
/// call that started it.
pub(super) struct CloneJob {
    pub(super) gh_cli: Arc<dyn GhCli>,
    pub(super) jobs: CloneJobs,
    /// The seam the outcome and the progress are announced on. `None` in a
    /// configuration that wired no sink (the domain tests that do not observe
    /// events), where the clone still runs and the outcome is only logged.
    pub(super) event_sink: Option<AsyncEventSink>,
    pub(super) repo_owner: String,
    pub(super) repo_name: String,
    /// The directory the destination sits in: a registered clone root, or
    /// `<home>/repos/<owner>` for Delta's own clone.
    pub(super) clone_root: String,
    pub(super) destination: String,
    /// The temporary directory the job assembles the clone in.
    pub(super) temp: String,
    /// Where an earlier version of Delta assembled the same clone
    /// ([`super::LEGACY_TEMP_PREFIX`]): one its dead server left there is
    /// cleared with [`Self::temp`]'s leftovers.
    pub(super) legacy_temp: String,
    /// Whether a clone already at the destination when the job starts counts
    /// as the job's outcome. For Delta's own clone it does: a job that
    /// finished just before this one was claimed put it there, and it is the
    /// clone the waiting sessions want. A request to clone into a clone root
    /// refuses an existing destination before any job starts, so for it the
    /// rename below reports the conflict instead.
    pub(super) accept_existing: bool,
}

/// Run one clone job to completion, or until nobody wants it any more, and
/// announce the outcome.
///
/// `stopped` fires when the last waiting session leaves a job no request
/// asked for ([`CloneJobs::leave`]). The attempt is then dropped — which ends
/// the `gh` process — and its temporary directory removed; a session that
/// joined meanwhile gets a fresh attempt.
pub(super) async fn run(job: CloneJob, mut stopped: oneshot::Receiver<()>) {
    loop {
        let outcome = tokio::select! {
            outcome = clone_into_place(&job) => outcome,
            // A dropped sender (the entry retired some other way) reads as a
            // stop too: nothing is left to deliver an outcome to.
            _ = &mut stopped => {
                // The attempt's future is dropped by now, and with it the
                // clone process, so nothing writes into the directory any more.
                remove_temp(&job, "a stopped clone").await;
                tracing::info!(
                    destination = job.destination,
                    "stopped cloning {}/{}: no session waits for it any more",
                    job.repo_owner,
                    job.repo_name,
                );
                match job.jobs.restart_or_retire(&job.destination) {
                    Some(next) => {
                        stopped = next;
                        continue;
                    }
                    None => return,
                }
            }
        };
        if let Err(reason) = &outcome {
            // The temporary directory is the only trace a failed clone leaves,
            // and leaving it would make the next attempt's cleanup the thing
            // that rescues it. Remove it here, where the failure is known.
            remove_temp(&job, reason).await;
        }
        announce(job, outcome);
        return;
    }
}

/// Remove the job's temporary directory, logging (not failing) when it cannot
/// be removed: the next job for the destination clears it first anyway.
async fn remove_temp(job: &CloneJob, why: &str) {
    if let Err(err) = remove_dir_all_if_present(&job.temp).await {
        tracing::warn!(
            temp = job.temp,
            error = %err,
            why,
            "could not remove the temporary directory of a clone that did not finish",
        );
    }
}

/// Retire the job and tell everyone who asked: the requests on the event
/// seam, the waiting sessions on their own mailboxes.
fn announce(job: CloneJob, outcome: Result<(), String>) {
    // Retire the entry *before* announcing: a client that reacts to a failure
    // by retrying immediately must start a new job, not silently join the dead
    // one and then wait forever for an outcome that will never come.
    let (requested, waiters) = job.jobs.finish(&job.destination);

    match &outcome {
        Ok(()) => tracing::info!(
            destination = job.destination,
            "cloned {}/{}",
            job.repo_owner,
            job.repo_name,
        ),
        Err(message) => tracing::warn!(
            destination = job.destination,
            message,
            "cloning {}/{} failed",
            job.repo_owner,
            job.repo_name,
        ),
    }

    for waiter in waiters {
        let Some(mailbox) = waiter.mailbox.upgrade() else {
            continue;
        };
        let _ = mailbox.send(SessionInput::CloneFinished {
            destination: job.destination.clone(),
            outcome: outcome.clone(),
        });
    }

    if !requested {
        return;
    }
    let event = match outcome {
        Ok(()) => SessionEvent::RepositoryCloneCompleted {
            repo_owner: job.repo_owner,
            repo_name: job.repo_name,
            clone_root: job.clone_root,
            destination_path: job.destination,
        },
        Err(message) => SessionEvent::RepositoryCloneFailed {
            repo_owner: job.repo_owner,
            repo_name: job.repo_name,
            clone_root: job.clone_root,
            destination_path: job.destination,
            message,
        },
    };
    match &job.event_sink {
        Some(sink) => sink.emit(event),
        None => tracing::debug!(
            ?event,
            "no event sink is wired; the clone outcome is not announced",
        ),
    }
}

/// Clone into the temporary directory and move it onto the destination.
///
/// The failure type is the message the user will be shown, so each step
/// reports in terms the user can act on.
async fn clone_into_place(job: &CloneJob) -> Result<(), String> {
    if job.accept_existing && super::path_exists(&job.destination).await {
        return Ok(());
    }
    // A temporary directory that already exists belongs to a job this process
    // does not know about — one whose server died mid-clone, since a live job
    // holds the destination's claim and would have sent us down the join path.
    // Its contents are a partial clone of exactly this repository, so removing
    // it is the only correct move: `gh` refuses a non-empty target anyway.
    // An earlier version's temporary directory is the same kind of leftover.
    for leftover in [&job.temp, &job.legacy_temp] {
        remove_dir_all_if_present(leftover)
            .await
            .map_err(|err| format!("could not clear the temporary clone directory: {err}"))?;
    }
    // A registered clone root exists by definition; the owner's directory
    // under Delta's home is made by the first clone of one of its
    // repositories.
    tokio::fs::create_dir_all(&job.clone_root)
        .await
        .map_err(|err| format!("could not create {}: {err}", job.clone_root))?;

    let progress = ProgressReporter::new(job);
    job.gh_cli
        .clone_repo(&job.repo_owner, &job.repo_name, &job.temp, &|report| {
            progress.report(report)
        })
        .await
        .map_err(|err| err.to_string())?;

    // The atomic step: within one directory a rename either happens or does
    // not, so the destination is never observed half-cloned.
    tokio::fs::rename(&job.temp, &job.destination)
        .await
        .map_err(|err| format!("could not move the finished clone into place: {err}"))
}

/// Turns git's progress lines into [`SessionEvent::PreparationProgress`] for
/// each session waiting for the clone, at most one every
/// [`PROGRESS_INTERVAL`] unless the phase changed.
struct ProgressReporter<'a> {
    job: &'a CloneJob,
    /// When the last event went out, and for which phase.
    last: Mutex<Option<(Instant, String)>>,
}

impl<'a> ProgressReporter<'a> {
    fn new(job: &'a CloneJob) -> Self {
        Self {
            job,
            last: Mutex::new(None),
        }
    }

    fn report(&self, progress: CloneProgress) {
        let Some(sink) = &self.job.event_sink else {
            return;
        };
        {
            let mut last = self.last.lock().expect("progress throttle poisoned");
            let now = Instant::now();
            let due = match last.as_ref() {
                None => true,
                Some((at, phase)) => {
                    phase != &progress.phase || now.duration_since(*at) >= PROGRESS_INTERVAL
                }
            };
            if !due {
                return;
            }
            *last = Some((now, progress.phase.clone()));
        }
        for session_id in self.job.jobs.waiters(&self.job.destination) {
            sink.emit(self.event(session_id, &progress));
        }
    }

    fn event(&self, session_id: SessionId, progress: &CloneProgress) -> SessionEvent {
        SessionEvent::PreparationProgress {
            session_id,
            repo_owner: self.job.repo_owner.clone(),
            repo_name: self.job.repo_name.clone(),
            phase: progress.phase.clone(),
            percent: progress.percent,
        }
    }
}
