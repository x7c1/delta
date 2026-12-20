//! A pane adopted from the previous run — at boot, at boot only to be ended for
//! a moved port, or by the resume backstop — keeps its name for the rest of the
//! run: once it is closed and its tmux session killed, the name is free in tmux
//! again, but no launch in this run is handed it. A launch is identified by its
//! pane token — its board credential is withdrawn by it — so a reused name would
//! let the closed launch's late `SessionClosed` revoke the new launch's
//! credential.

use crate::interactor::testing::*;
use crate::HookEndpointChange;

use super::readoption_support::{left_behind, survives};

#[tokio::test]
async fn a_new_launch_never_takes_the_name_of_a_pane_adopted_in_the_same_run() {
    let ix = interactor();
    // The previous run left `delta-1` (session B) and `delta-2` (session A).
    let _b = left_behind(&ix, "sess-B", "delta-1").await;
    let a = left_behind(&ix, "sess-A", "delta-2").await;
    survives(&ix, "delta-1");
    survives(&ix, "delta-2");
    let summary = ix
        .readopt_surviving_sessions(HookEndpointChange::Unchanged)
        .await
        .unwrap();
    assert_eq!(summary.adopted, 2);

    // Closing A kills `delta-2`, so tmux no longer knows the name.
    ix.close_session(&a).await.unwrap();
    assert_eq!(
        ix.tmux_fake().killed.lock().unwrap().clone(),
        vec!["delta-2".to_owned()]
    );

    // Reopening A at once resumes it under a fresh name…
    ix.open_session(&a).await.unwrap();
    // …and so does a brand-new session.
    ix.new_session().await.unwrap();
    ix.await_launch().await;

    let created: Vec<String> = ix
        .tmux_fake()
        .created
        .lock()
        .unwrap()
        .iter()
        .map(|c| c.name.clone())
        .collect();
    assert_eq!(
        created.len(),
        2,
        "the resume and the fresh spawn: {created:?}"
    );
    for name in &created {
        assert!(
            name != "delta-1" && name != "delta-2",
            "a launch took {name}, a name adopted earlier in this run"
        );
    }
    assert_ne!(created[0], created[1], "each launch has a name of its own");
}

/// A moved port ends the adopted pane at boot, so its name is free in tmux
/// before anything else runs; the resume that follows still takes another.
#[tokio::test]
async fn a_pane_ended_for_a_moved_port_keeps_its_name_from_the_resume() {
    let ix = interactor();
    let a = left_behind(&ix, "sess-A", "delta-1").await;
    survives(&ix, "delta-1");
    let summary = ix
        .readopt_surviving_sessions(HookEndpointChange::PortMoved)
        .await
        .unwrap();
    assert_eq!(summary.ended, 1);
    assert_eq!(
        ix.tmux_fake().killed.lock().unwrap().clone(),
        vec!["delta-1".to_owned()]
    );

    ix.open_session(&a).await.unwrap();

    let created = ix.tmux_fake().created.lock().unwrap().clone();
    let resumed = created.last().expect("the session was resumed");
    assert_ne!(
        resumed.name, "delta-1",
        "the resume took the name of the pane the moved port ended"
    );
}

/// The resume backstop adopts a surviving pane without boot having run; once
/// that pane is closed, reopening the session still takes another name.
#[tokio::test]
async fn a_pane_adopted_by_the_resume_backstop_keeps_its_name_after_it_is_closed() {
    let ix = interactor();
    let a = left_behind(&ix, "sess-A", "delta-1").await;
    survives(&ix, "delta-1");

    ix.open_session(&a).await.unwrap();
    assert!(
        ix.tmux_fake().created.lock().unwrap().is_empty(),
        "the backstop adopted the pane instead of resuming"
    );
    ix.close_session(&a).await.unwrap();
    assert_eq!(
        ix.tmux_fake().killed.lock().unwrap().clone(),
        vec!["delta-1".to_owned()]
    );

    ix.open_session(&a).await.unwrap();

    let created = ix.tmux_fake().created.lock().unwrap().clone();
    let resumed = created.last().expect("the session was resumed");
    assert_ne!(
        resumed.name, "delta-1",
        "the resume took the name of the pane the backstop adopted"
    );
}
