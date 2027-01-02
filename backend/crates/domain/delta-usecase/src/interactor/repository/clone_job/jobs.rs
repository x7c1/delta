//! [`CloneJobs`]: the in-flight clone jobs of this process, and who waits for
//! each.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use delta_model::SessionId;
use tokio::sync::{mpsc, oneshot};

use crate::interactor::session_actor::input::SessionInput;

/// A session waiting for a clone: the session the clone's outcome is posted
/// to, and a weak handle to its actor's mailbox to post it on.
///
/// Weak, like every handle a background task holds on a mailbox, so a job
/// never keeps an actor alive.
#[derive(Clone)]
pub(in crate::interactor) struct CloneWaiter {
    pub(in crate::interactor) session_id: SessionId,
    pub(in crate::interactor) mailbox: mpsc::WeakUnboundedSender<SessionInput>,
}

/// What claiming a destination came to.
pub(super) enum Claim {
    /// No job was running for the destination: the caller starts one, which
    /// stops when the receiver fires (see [`CloneJobs::leave`]).
    Start(oneshot::Receiver<()>),
    /// A job for the destination is already running and the session joined
    /// it: its outcome serves that session too.
    Joined,
}

/// One running job's record.
struct JobEntry {
    /// The sessions waiting for the clone, in the order they joined.
    waiters: Vec<CloneWaiter>,
    /// Stops the running attempt. `None` once fired, until the job starts a
    /// fresh attempt for a session that joined after the stop.
    stop: Option<oneshot::Sender<()>>,
}

/// The in-flight clone jobs of this process, keyed by destination path.
///
/// Cheap to clone (the map is behind an [`Arc`]) so a spawned job can hold the
/// same registry the interactor does and retire its own entry when it
/// finishes. Purely in-memory: a restart forgets every job (see the
/// `clone_job` module for what that deliberately costs, and the
/// boot-time sweep of preparing sessions for how a session that waited for one
/// learns of it).
///
/// The lock is a plain mutex, never held across an await: every operation is
/// a few map edits.
#[derive(Clone, Default)]
pub(in crate::interactor) struct CloneJobs {
    in_flight: Arc<Mutex<HashMap<String, JobEntry>>>,
}

impl CloneJobs {
    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<String, JobEntry>> {
        self.in_flight.lock().expect("clone job registry poisoned")
    }

    /// Claim `destination` for `waiter`: start a job when none is running for
    /// it, or join the one that is.
    ///
    /// Joining is what keeps one destination to one `gh` process: the second
    /// session started from the same repository waits on the job already
    /// running.
    pub(super) fn claim(&self, destination: &str, waiter: CloneWaiter) -> Claim {
        let mut map = self.map();
        if let Some(entry) = map.get_mut(destination) {
            if !entry
                .waiters
                .iter()
                .any(|known| known.session_id == waiter.session_id)
            {
                entry.waiters.push(waiter);
            }
            return Claim::Joined;
        }
        let (stop, stopped) = oneshot::channel();
        map.insert(
            destination.to_owned(),
            JobEntry {
                waiters: vec![waiter],
                stop: Some(stop),
            },
        );
        Claim::Start(stopped)
    }

    /// Take `session_id` off the sessions waiting for the clone into
    /// `destination`, and stop the job when no other session waits for it.
    /// Returns whether the job was told to stop.
    ///
    /// The job does the stopping itself — it ends the `gh` process, removes
    /// its temporary directory and retires its entry — so a session that joins
    /// in the meantime is not lost: the job finds it waiting once the cleanup
    /// is done and starts the clone afresh for it
    /// ([`Self::restart_or_retire`]).
    pub(in crate::interactor) fn leave(&self, destination: &str, session_id: &SessionId) -> bool {
        let mut map = self.map();
        let Some(entry) = map.get_mut(destination) else {
            return false;
        };
        entry
            .waiters
            .retain(|waiter| &waiter.session_id != session_id);
        if !entry.waiters.is_empty() {
            return false;
        }
        match entry.stop.take() {
            Some(stop) => {
                // A job that already finished its attempt dropped its
                // receiver; there is nothing left to stop then.
                let _ = stop.send(());
                true
            }
            None => false,
        }
    }

    /// The sessions waiting for the clone into `destination` right now.
    pub(super) fn waiters(&self, destination: &str) -> Vec<SessionId> {
        self.map()
            .get(destination)
            .map(|entry| {
                entry
                    .waiters
                    .iter()
                    .map(|waiter| waiter.session_id.clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Retire a finished job's entry, returning who waited for it, for the job
    /// to announce its outcome to.
    ///
    /// Called before the outcome is announced: an announcement that arrived
    /// while the entry still stood would invite a retry that silently joined
    /// the job it was retrying.
    pub(super) fn finish(&self, destination: &str) -> Vec<CloneWaiter> {
        self.map()
            .remove(destination)
            .map(|entry| entry.waiters)
            .unwrap_or_default()
    }

    /// After a stopped attempt has been cleaned up: start a fresh attempt when
    /// someone joined while it was stopping (returning its stop signal), or
    /// retire the entry when nobody did.
    pub(super) fn restart_or_retire(&self, destination: &str) -> Option<oneshot::Receiver<()>> {
        let mut map = self.map();
        let entry = map.get_mut(destination)?;
        if entry.waiters.is_empty() {
            map.remove(destination);
            return None;
        }
        let (stop, stopped) = oneshot::channel();
        entry.stop = Some(stop);
        Some(stopped)
    }
}

#[cfg(test)]
mod tests;
