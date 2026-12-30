//! What a later migration step does to rows written at the current baseline:
//! each one still reads back correctly, with the newly added column NULL.

use delta_model::{AgentProvider, ContentBlock, Message, MessageUuid, Role, SendStatus};

use super::super::super::SqliteStore;
use super::super::new_session;
use crate::migrations::{migrate, Step};
use crate::SCHEMA_VERSION;

/// Apply a synthetic next-version step to an open store, standing in for the
/// first real migration that will ride a later change.
///
/// The step is additive and touches only the named table, so nothing else in the
/// store's behaviour can explain a row that fails to read back afterwards.
async fn apply_next_step(store: &SqliteStore, sql: &'static str) {
    let conn = store.conn.lock().await;
    let steps = [Step::additive(SCHEMA_VERSION + 1, sql)];
    migrate(
        &conn,
        &steps,
        SCHEMA_VERSION,
        SCHEMA_VERSION + 1,
        // In-memory: there is no file to snapshot, and an additive step would
        // not ask for one anyway.
        None,
    )
    .expect("the synthetic step applies");
}

/// Read a nullable TEXT column with no bound parameters, straight from SQLite —
/// the added columns below have no domain read path.
async fn read_optional_text(store: &SqliteStore, sql: &str) -> Option<String> {
    let conn = store.conn.lock().await;
    conn.query_row(sql, [], |row| row.get(0)).unwrap()
}

/// A queued send recorded before a later step must survive it, keep every field
/// it had, and stay on the normal dispatch path — a newly added column reading
/// NULL is exactly the "this row predates the column" meaning.
#[tokio::test]
async fn a_send_recorded_before_a_later_step_survives_and_still_dispatches() {
    let store = SqliteStore::open_in_memory().unwrap();
    let (session, main) = store.register_session(new_session()).await.unwrap();
    let queued = store
        .enqueue_queued_send(&session.id, main, None, "held", None)
        .await
        .unwrap();

    apply_next_step(&store, "ALTER TABLE send ADD COLUMN dispatch_note TEXT;").await;

    let reloaded = store.send(queued.id).await.unwrap().unwrap();
    assert_eq!(reloaded.status, SendStatus::Queued);
    assert_eq!(reloaded.text, "held");
    assert_eq!(
        reloaded.held_at, None,
        "a queued send that was never held stays unheld"
    );
    assert_eq!(
        store
            .next_queued_send(&session.id)
            .await
            .unwrap()
            .expect("the pre-migration queued row still dispatches normally")
            .id,
        queued.id,
    );
    assert_eq!(
        read_optional_text(&store, "SELECT dispatch_note FROM send").await,
        None,
        "the column added by the later step reads NULL on the older row",
    );
}

/// A message ingested before a later step must keep its body and its metadata,
/// and load through the normal read path with the newly added column NULL.
#[tokio::test]
async fn a_message_ingested_before_a_later_step_keeps_its_metadata() {
    let store = SqliteStore::open_in_memory().unwrap();
    let (session, main) = store.register_session(new_session()).await.unwrap();
    store
        .upsert_messages(&[Message {
            uuid: MessageUuid::from("a-1"),
            session_id: session.id.clone(),
            thread_id: main,
            role: Role::Assistant,
            linear_parent_uuid: None,
            semantic_parent_uuid: None,
            prompt_id: None,
            seq: 0,
            content_text: Some("answer".into()),
            content: vec![ContentBlock::Text {
                text: "answer".into(),
            }],
            created_at: Some("2026-01-01T00:00:00Z".into()),
            model: Some("claude-opus-4-8".into()),
            git_branch: Some("main".into()),
            cwd: Some("/work".into()),
            response_time_ms: Some(9400.0),
            provider_item_id: None,
        }])
        .await
        .unwrap();

    apply_next_step(&store, "ALTER TABLE message ADD COLUMN token_cost REAL;").await;

    let view = store.thread_messages(main).await.unwrap();
    assert_eq!(view.len(), 1);
    assert_eq!(view[0].uuid, MessageUuid::from("a-1"));
    assert_eq!(view[0].content_text.as_deref(), Some("answer"));
    assert_eq!(view[0].model.as_deref(), Some("claude-opus-4-8"));
    assert_eq!(view[0].git_branch.as_deref(), Some("main"));
    assert_eq!(view[0].cwd.as_deref(), Some("/work"));
    assert_eq!(view[0].response_time_ms, Some(9400.0));
    assert_eq!(view[0].provider_item_id, None);
    assert_eq!(
        read_optional_text(&store, "SELECT CAST(token_cost AS TEXT) FROM message").await,
        None,
        "the column added by the later step reads NULL on the older row",
    );

    // The row is still writable through the normal upsert path afterwards.
    store
        .upsert_messages(&[Message {
            uuid: MessageUuid::from("a-1"),
            session_id: session.id.clone(),
            thread_id: main,
            role: Role::Assistant,
            linear_parent_uuid: None,
            semantic_parent_uuid: None,
            prompt_id: None,
            seq: 0,
            content_text: Some("edited".into()),
            content: vec![ContentBlock::Text {
                text: "edited".into(),
            }],
            created_at: Some("2026-01-01T00:00:00Z".into()),
            model: Some("claude-opus-4-8".into()),
            git_branch: None,
            cwd: None,
            response_time_ms: Some(1234.0),
            provider_item_id: None,
        }])
        .await
        .unwrap();
    let view = store.thread_messages(main).await.unwrap();
    assert_eq!(view[0].content_text.as_deref(), Some("edited"));
    assert_eq!(view[0].response_time_ms, Some(1234.0));
}

/// An outstanding subagent launch recorded before a later step keeps its
/// thread attribution — the whole point of the row — and can still be upgraded
/// with the task id the `PostToolUse(Agent)` hook learns later.
#[tokio::test]
async fn a_subagent_launch_recorded_before_a_later_step_keeps_its_thread() {
    let store = SqliteStore::open_in_memory().unwrap();
    let (session, main) = store.register_session(new_session()).await.unwrap();
    store
        .record_subagent_launch(&session.id, "toolu_legacy", main)
        .await
        .unwrap();

    apply_next_step(
        &store,
        "ALTER TABLE subagent_launch ADD COLUMN launched_by TEXT;",
    )
    .await;

    let launches = store
        .outstanding_subagent_launches(&session.id)
        .await
        .unwrap();
    let launch = launches
        .get("toolu_legacy")
        .expect("the launch survives the migration");
    assert_eq!(launch.thread_id, main);
    assert!(
        launch.task_id.is_none(),
        "a launch whose PostToolUse has not landed yet has no task id"
    );

    store
        .upgrade_subagent_task_id(&session.id, "toolu_legacy", "agent_abc")
        .await
        .unwrap();
    let after = store
        .outstanding_subagent_launches(&session.id)
        .await
        .unwrap();
    assert_eq!(
        after.get("toolu_legacy").and_then(|l| l.task_id.clone()),
        Some("agent_abc".to_owned())
    );
    assert_eq!(
        read_optional_text(&store, "SELECT launched_by FROM subagent_launch").await,
        None,
        "the column added by the later step reads NULL on the older row",
    );
}

/// A session and a launch option written before a later step still read back as
/// Claude rows: `provider = 'claude'` and no provider-minted ids. These columns
/// carry a constant `NOT NULL DEFAULT`, so the historical meaning survives any
/// later step without a backfill.
#[tokio::test]
async fn a_session_written_before_a_later_step_stays_a_claude_row() {
    let store = SqliteStore::open_in_memory().unwrap();
    let (session, _main) = store.register_session(new_session()).await.unwrap();
    store
        .create_launch_option(
            Some("plugins"),
            "--plugin-dir",
            Some("/plug"),
            false,
            AgentProvider::Claude,
        )
        .await
        .unwrap();

    apply_next_step(&store, "ALTER TABLE session ADD COLUMN closed_at TEXT;").await;

    let reloaded = store
        .session(&session.id)
        .await
        .unwrap()
        .expect("the session still loads");
    assert_eq!(reloaded.provider, AgentProvider::Claude);
    assert_eq!(reloaded.provider_session_id, None);
    assert_eq!(reloaded.provider_thread_id, None);
    assert_eq!(
        read_optional_text(&store, "SELECT closed_at FROM session").await,
        None,
        "the column added by the later step reads NULL on the older row",
    );

    let options = store
        .list_launch_options()
        .await
        .expect("the launch option registry still loads");
    assert_eq!(options.len(), 1);
    assert_eq!(options[0].provider, AgentProvider::Claude);
}
