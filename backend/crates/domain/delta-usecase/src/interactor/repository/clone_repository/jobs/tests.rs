//! The registry's side of stopping a clone: a session or a request that claims
//! the destination while the stopped attempt is being cleaned up is kept, and
//! gets a fresh attempt instead of waiting for an outcome that never comes.

use delta_model::SessionId;
use tokio::sync::mpsc;

use super::{Claim, CloneJobs, CloneWaiter, Requester};
use crate::interactor::session_actor::input::SessionInput;

const DESTINATION: &str = "/home/repos/x7c1/delta";

fn waiter(id: &str, mailbox: &mpsc::UnboundedSender<SessionInput>) -> Requester {
    Requester::Session(CloneWaiter {
        session_id: SessionId::from(id),
        mailbox: mailbox.downgrade(),
    })
}

/// Claim the destination for session `a`, then have `a` leave, which stops
/// the attempt; returns the attempt's stop signal, already fired.
fn a_stopping_job(
    jobs: &CloneJobs,
    mailbox: &mpsc::UnboundedSender<SessionInput>,
) -> tokio::sync::oneshot::Receiver<()> {
    let Claim::Start(mut stopped) = jobs.claim(DESTINATION, waiter("a", mailbox)) else {
        panic!("nothing runs for the destination yet");
    };
    assert!(jobs.leave(DESTINATION, &SessionId::from("a")));
    assert!(stopped.try_recv().is_ok(), "the attempt is told to stop");
    stopped
}

#[test]
fn a_session_that_claims_a_stopping_job_gets_a_fresh_attempt() {
    let jobs = CloneJobs::default();
    let (mailbox, _inbox) = mpsc::unbounded_channel();
    a_stopping_job(&jobs, &mailbox);

    assert!(matches!(
        jobs.claim(DESTINATION, waiter("b", &mailbox)),
        Claim::Joined
    ));
    let mut next = jobs
        .restart_or_retire(DESTINATION)
        .expect("the job starts afresh for the session that joined");
    assert_eq!(jobs.waiters(DESTINATION), [SessionId::from("b")]);

    // The fresh attempt stops the same way once its last session leaves.
    assert!(jobs.leave(DESTINATION, &SessionId::from("b")));
    assert!(next.try_recv().is_ok());
    assert!(jobs.restart_or_retire(DESTINATION).is_none());
    assert!(jobs.waiters(DESTINATION).is_empty());
}

#[test]
fn a_request_that_claims_a_stopping_job_gets_a_fresh_attempt() {
    let jobs = CloneJobs::default();
    let (mailbox, _inbox) = mpsc::unbounded_channel();
    a_stopping_job(&jobs, &mailbox);

    assert!(matches!(
        jobs.claim(DESTINATION, Requester::Request),
        Claim::Joined
    ));
    assert!(jobs.restart_or_retire(DESTINATION).is_some());
    let (requested, waiters) = jobs.finish(DESTINATION);
    assert!(requested);
    assert!(waiters.is_empty());
}

#[test]
fn a_stopped_job_nobody_claimed_is_retired() {
    let jobs = CloneJobs::default();
    let (mailbox, _inbox) = mpsc::unbounded_channel();
    a_stopping_job(&jobs, &mailbox);

    assert!(jobs.restart_or_retire(DESTINATION).is_none());
    assert!(
        matches!(
            jobs.claim(DESTINATION, waiter("b", &mailbox)),
            Claim::Start(_)
        ),
        "the next session starts a job of its own"
    );
}
