//! Opening a closed session whose remembered pane is still running adopts that
//! pane instead of resuming — and that is an opening like a resume: the
//! session's opening is dated, so the session list places it after every
//! session opened before it, where a just-resumed session goes.

use delta_model::SessionId;

use crate::interactor::testing::*;

use super::opening_order_support::{open_ids, opened_at};
use super::readoption_support::{left_behind, pane_for, survives, SURVIVING_TOKEN};

/// What the adopt path logs when it cannot date the opening — the same line a
/// resume logs.
const NOT_RECORDED: &str = "could not record when the session was opened again";

/// `sess-A` is left behind by a previous process (its pane still running, but
/// boot never adopted it), then two other sessions are started and open. So
/// `sess-A` is the oldest opening until it is opened again.
async fn adopted_after_two_others(ix: &TestInteractor) -> SessionId {
    let id = left_behind(ix, "sess-A", SURVIVING_TOKEN).await;
    survives(ix, SURVIVING_TOKEN);
    for other in ["sess-B", "sess-C"] {
        ix.on_user_prompt_submit(submit_for(other, &format!("/tmp/{other}.jsonl"), "seed"))
            .await
            .unwrap();
        ix.bind_open_session(&format!("delta-{other}"), &SessionId::from(other))
            .await;
    }
    id
}

#[tokio::test]
async fn open_session_on_an_adopted_pane_lists_it_after_the_sessions_opened_before_it() {
    let ix = interactor();
    let id = adopted_after_two_others(&ix).await;
    let before = opened_at(&ix, &id).await;
    let latest_other = opened_at(&ix, &SessionId::from("sess-C")).await;
    assert!(before < latest_other, "sess-A starts as the oldest opening");

    ix.open_session(&id).await.unwrap();

    assert_eq!(
        ix.bound_pane(&id).await,
        Some(pane_for(SURVIVING_TOKEN)),
        "opened on the pane that survived"
    );
    assert!(
        ix.tmux_fake().created.lock().unwrap().is_empty(),
        "nothing was launched: the pane was adopted"
    );
    let after = opened_at(&ix, &id).await;
    assert!(
        after > latest_other,
        "the opening was dated after every other opening: {after} vs {latest_other}"
    );
    assert_eq!(
        open_ids(&ix).await,
        vec!["sess-B", "sess-C", "sess-A"],
        "the session opened on an adopted pane is listed below every open session"
    );
}

/// A failure to date the opening does not fail the open: the pane is adopted
/// and the session works, it only keeps its previous place in the list — and
/// the failure is logged, as a resume logs it.
#[tokio::test]
async fn a_failure_to_date_the_opening_does_not_fail_the_open_on_an_adopted_pane() {
    let ix = interactor();
    let id = adopted_after_two_others(&ix).await;
    let before = opened_at(&ix, &id).await;
    ix.store().inner.lock().unwrap().fail_record_session_opened = true;
    let (logs, _guard) = capture_warnings();

    ix.open_session(&id).await.unwrap();

    assert_eq!(ix.bound_pane(&id).await, Some(pane_for(SURVIVING_TOKEN)));
    assert!(ix.is_session_open(&id).await);
    assert_eq!(
        opened_at(&ix, &id).await,
        before,
        "the opening kept its old date"
    );
    assert_eq!(
        open_ids(&ix).await,
        vec!["sess-A", "sess-B", "sess-C"],
        "the session keeps its previous place"
    );
    let logged = logs.text();
    let line = logged
        .lines()
        .find(|l| l.contains(NOT_RECORDED))
        .unwrap_or_else(|| panic!("the failure is logged: {logged:?}"));
    assert!(
        line.contains("WARN") && line.contains("sess-A") && line.contains("injected"),
        "the warning names the session and the cause: {line}"
    );
}
