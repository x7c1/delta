//! The hold a test puts on the fake's worktree build.

use std::sync::{Arc, Mutex};

use tokio::sync::Notify;

/// A hold on the fake's worktree build, so a test can observe the window in
/// which a session is accepted but not yet launched.
///
/// The real cost this stands in for is a `git fetch` plus a full checkout of a
/// large repository — the whole reason the launch moved off the request path.
/// Holding it open is what lets a test prove the `POST` answered *first*: while
/// the gate is closed, `create_worktree` / `add_worktree_checkout` park before
/// recording anything, so an empty `created` log is evidence that the build has
/// not run rather than a race that happened to be won.
#[derive(Clone)]
pub(crate) struct WorktreeGate(Arc<WorktreeGateInner>);

struct WorktreeGateInner {
    open: Mutex<bool>,
    opened: Notify,
}

impl WorktreeGate {
    /// A gate that is closed: every worktree build waits until [`Self::open`].
    pub(crate) fn closed() -> Self {
        Self(Arc::new(WorktreeGateInner {
            open: Mutex::new(false),
            opened: Notify::new(),
        }))
    }

    /// Let the held (and every later) worktree build through.
    pub(crate) fn open(&self) {
        *self.0.open.lock().unwrap() = true;
        self.0.opened.notify_waiters();
    }

    pub(super) async fn wait(&self) {
        loop {
            // Register for the notification *before* re-reading the flag, so an
            // `open()` landing between the two is not missed.
            let opened = self.0.opened.notified();
            if *self.0.open.lock().unwrap() {
                return;
            }
            opened.await;
        }
    }
}
