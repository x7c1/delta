//! The sends a session holds while it waits for its repository's clone are
//! delivered in order, from the first, once its agent binds.

use super::repository_start_support::*;
use crate::interactor::testing::*;

#[tokio::test]
async fn sends_made_while_preparing_are_delivered_in_order_once_the_agent_binds() {
    let start = RepositoryStart::new(FakeGhCli::blocking_clone());
    let id = start.start("first").await;
    let main = start.ix.store().main_thread_id(&id).await.unwrap();
    start
        .ix
        .enqueue_send(to(main), "second", None)
        .await
        .expect("a send to a preparing session is queued");
    let refused = start
        .ix
        .enqueue_send(
            branch_off(main, &delta_model::MessageUuid::from("nothing")),
            "a branch",
            None,
        )
        .await;
    assert!(
        matches!(refused, Err(crate::Error::SessionSpawning(_))),
        "a preparing session has nothing to branch from, got {refused:?}"
    );

    start.gh.release_clone();
    start.wait_until_pending(&id).await;
    let created = start.ix.tmux_fake().created.lock().unwrap().clone();
    assert_eq!(created.len(), 1);
    assert!(
        !created[0].command.iter().any(|arg| arg == "first"),
        "the first send is not carried on the launch's command line: {:?}",
        created[0].command
    );
    assert!(start.ix.tmux_fake().sent.lock().unwrap().is_empty());

    start
        .ix
        .on_session_start(session_start(id.as_str(), "startup"))
        .await
        .unwrap();
    start.ix.with_runtime(&id, |_| ()).await;

    let typed: Vec<String> = start
        .ix
        .tmux_fake()
        .sent
        .lock()
        .unwrap()
        .iter()
        .map(|(_, text)| text.clone())
        .collect();
    assert_eq!(typed, ["first"], "the oldest send goes first, alone");
    start
        .ix
        .on_user_prompt_submit(submit_for(id.as_str(), "/work/t.jsonl", "first"))
        .await
        .unwrap();
    start
        .ix
        .on_stop(crate::ports::StopHook {
            session_id: id.clone(),
            stop_reason: None,
        })
        .await
        .unwrap();
    let typed: Vec<String> = start
        .ix
        .tmux_fake()
        .sent
        .lock()
        .unwrap()
        .iter()
        .map(|(_, text)| text.clone())
        .collect();
    assert_eq!(
        typed,
        ["first", "second"],
        "the next goes at the turn's end"
    );
}
