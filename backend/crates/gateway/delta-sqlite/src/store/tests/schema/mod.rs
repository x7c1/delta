//! The startup schema gate, and what a later migration step does to rows that
//! were already there.
//!
//! The ladder's own mechanics — ordering, transactions, backups — are tested in
//! `crate::migrations::tests` against synthetic ladders. What is pinned here is
//! the store's behaviour around them: which databases it opens, which it
//! refuses, and that a row written at the current baseline still reads back
//! correctly (with any newly added column NULL) once a later step has been
//! applied over it. That last part is the real shape of every past additive
//! column change — `send.held_at`, the `message` metadata columns,
//! `subagent_launch.task_id`, the provider columns — now that they are all part
//! of the v3 baseline and can no longer be simulated by dropping them.
//!
//! The other shape pinned here is the *forward* one: a database built the way
//! an older binary left it (see [`downgrade_sql`]) is opened and must come out
//! current with its overlay intact — one test per generation the ladder still
//! carries.

use delta_model::{AgentProvider, ContentBlock, Message, MessageUuid, Role, SendStatus, SessionId};
use delta_usecase::SpawningSession;

use super::super::SqliteStore;
use super::{new_session, spawning_session};
use crate::migrations::{migrate, Step, UNDO_HELD_AT_RENAME};
use crate::SCHEMA_VERSION;

mod board_seen_seeding;
mod session_awaited_repository;
mod session_pane_columns;
mod subagent_launch_columns;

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

/// SQL that undoes every ladder step above `version`, leaving a
/// current-generation database looking exactly like one an older binary left
/// behind — the starting point a "migrates forward" test needs.
///
/// One place rather than inline per test, so a new step is accounted for once.
/// Forgetting to extend it does not silently weaken a test: the re-migration
/// then re-applies a step whose effect is still present and fails loudly (a
/// duplicate column, a table that already exists).
fn downgrade_sql(version: u32) -> String {
    let mut sql = String::new();
    // v21 added when each board id was last seen.
    if version < 21 {
        sql.push_str("DROP TABLE board_seen;\n");
    }
    // v20 added the repository a preparing session waits for.
    if version < 20 {
        sql.push_str("ALTER TABLE session DROP COLUMN awaited_repository;\n");
    }
    // v18 and v19 rebuilt the comment tables to admit more kinds of target. They
    // have nothing to undo: rebuilding the rebuilt tables gives them again.
    // v17 added the boards Delta created.
    if version < 17 {
        sql.push_str("DROP TABLE created_board;\n");
    }
    // v16 added what the person has read of each comment thread.
    if version < 16 {
        sql.push_str("ALTER TABLE board_thread DROP COLUMN person_read_seq;\n");
    }
    // v15 added the comment tables.
    if version < 15 {
        sql.push_str(
            "DROP TABLE board_comment;\n\
             DROP TABLE board_thread;\n",
        );
    }
    // v14 added the board-change tables.
    if version < 14 {
        sql.push_str(
            "DROP TABLE board_change_cursor;\n\
             DROP TABLE board_change;\n",
        );
    }
    // v13 added the `board_layout` table.
    if version < 13 {
        sql.push_str("DROP TABLE board_layout;\n");
    }
    // v12 added what a launch row needs to light the running indicator again.
    if version < 12 {
        sql.push_str(
            "ALTER TABLE subagent_launch DROP COLUMN drives_indicator;\n\
             ALTER TABLE subagent_launch DROP COLUMN subagent_type;\n\
             ALTER TABLE subagent_launch DROP COLUMN description;\n",
        );
    }
    // v11 added the session's close reason.
    if version < 11 {
        sql.push_str("ALTER TABLE session DROP COLUMN closed_reason;\n");
    }
    // v10 added the session's remembered pane.
    if version < 10 {
        sql.push_str(
            "ALTER TABLE session DROP COLUMN tmux_session;\n\
             ALTER TABLE session DROP COLUMN tmux_pane;\n\
             ALTER TABLE session DROP COLUMN hooks_unreachable;\n",
        );
    }
    // v9 added the session's failure reason.
    if version < 9 {
        sql.push_str("ALTER TABLE session DROP COLUMN failure_reason;\n");
    }
    // v8 added the thread's denormalized recency column. Dropping it also
    // discards the values the step's backfill wrote, which is exactly what an
    // older binary's file looks like.
    if version < 8 {
        sql.push_str("ALTER TABLE thread DROP COLUMN last_activity_at;\n");
    }
    // v7 added the session's PR-origin snapshot column.
    if version < 7 {
        sql.push_str("ALTER TABLE session DROP COLUMN pull_request_number;\n");
    }
    // v6 renamed the send table's hold marker to `held_at`. The name it had
    // before lives with the step that retired it — spelling it anywhere else
    // is what the rename was for — so the undo comes from there.
    if version < 6 {
        sql.push_str(&format!("{UNDO_HELD_AT_RENAME}\n"));
    }
    // v5 added `launch_option.builtin_key` plus its unique index.
    if version < 5 {
        sql.push_str(
            "DROP INDEX IF EXISTS ux_launch_option_builtin_key;\n\
             ALTER TABLE launch_option DROP COLUMN builtin_key;\n",
        );
    }
    // v4 added the `prompt_template` table.
    if version < 4 {
        sql.push_str("DROP TABLE prompt_template;\n");
    }
    sql.push_str(&format!("PRAGMA user_version = {version};"));
    sql
}

/// A database written by the pre-ladder generation — stamped 3, with no
/// `prompt_template` table and no `launch_option.builtin_key` — is migrated
/// forward on open: the pending steps run, the file is re-stamped, and the
/// launch options that were already registered are still there.
#[tokio::test]
async fn a_v3_database_gains_the_prompt_template_table_and_keeps_its_launch_options() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v3.sqlite");
    let path_str = path.to_str().unwrap();

    // Build a v3 file: open at the current version, register a launch option,
    // then undo every later step so the file is exactly what the previous
    // generation left behind.
    {
        let store = SqliteStore::open(path_str).unwrap();
        store
            .create_launch_option(
                Some("plugins"),
                "--plugin-dir",
                Some("/opt/plugins"),
                true,
                AgentProvider::Claude,
            )
            .await
            .unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(3)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 3);

    let store = SqliteStore::open(path_str).unwrap();

    // The pending step ran and the file is current again.
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    // The registry the migration was *not* about is untouched.
    let options = store.list_launch_options().await.unwrap();
    assert_eq!(options.len(), 1, "the pre-existing launch option survives");
    assert_eq!(options[0].name, "--plugin-dir");
    assert_eq!(options[0].value.as_deref(), Some("/opt/plugins"));
    assert!(options[0].default_enabled);

    // The new table exists and is usable — empty, since the ladder creates it
    // rather than backfilling anything.
    assert!(store.list_prompt_templates().await.unwrap().is_empty());
    let created = store
        .create_prompt_template("Merge", "Once CI is green, merge.")
        .await
        .unwrap();
    assert_eq!(
        store.list_prompt_templates().await.unwrap(),
        vec![created],
        "the migrated database writes and reads templates normally"
    );
}

/// A database written at version 4 — the generation before `builtin_key` — is
/// migrated forward on open: the column and its unique index arrive, the file is
/// re-stamped, and every launch option that was already registered survives as
/// the **user's own** (`builtin_key` null), never mistaken for a row Delta
/// ships.
///
/// That last part is what keeps the delete refusal honest across an upgrade: a
/// pre-existing row wrongly marked as Delta's would become undeletable.
#[tokio::test]
async fn a_v4_database_gains_builtin_key_and_keeps_its_launch_options_as_the_users_own() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v4.sqlite");
    let path_str = path.to_str().unwrap();

    {
        let store = SqliteStore::open(path_str).unwrap();
        store
            .create_launch_option(
                Some("plugins"),
                "--plugin-dir",
                Some("/opt/plugins"),
                true,
                AgentProvider::Claude,
            )
            .await
            .unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(4)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 4);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let options = store.list_launch_options().await.unwrap();
    assert_eq!(options.len(), 1, "the pre-existing launch option survives");
    assert_eq!(options[0].name, "--plugin-dir");
    assert!(options[0].default_enabled, "and keeps its own flag");
    assert_eq!(
        options[0].builtin_key, None,
        "a row that predates the column is the user's own, not Delta's"
    );

    // The new column is usable: a preset materializes and the unique index the
    // upsert relies on is in place (a second upsert updates rather than
    // duplicates).
    let shipped = store
        .upsert_builtin_launch_option(
            "claude:model-opus",
            "Opus",
            "--model",
            Some("opus"),
            AgentProvider::Claude,
        )
        .await
        .unwrap();
    let again = store
        .upsert_builtin_launch_option(
            "claude:model-opus",
            "Opus",
            "--model",
            Some("opus"),
            AgentProvider::Claude,
        )
        .await
        .unwrap();
    assert_eq!(again.id, shipped.id);
    assert_eq!(store.list_launch_options().await.unwrap().len(), 2);
}

/// A database written at version 5 — the generation before the hold marker was
/// renamed — is migrated forward on open: the marker column becomes
/// `send.held_at`, and a row that was already held comes back held, with the
/// stamp it was held with and still out of the automatic dispatch path.
///
/// This is the ladder's first *destructive* step, so the upgrade also leaves
/// the pre-migration snapshot behind — the copy that makes a rewrite of an
/// existing shape recoverable if it turns out to have been wrong.
#[tokio::test]
async fn a_v5_database_renames_the_hold_marker_and_keeps_a_held_row_held() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v5.sqlite");
    let path_str = path.to_str().unwrap();

    // Build a v5 file holding a parked send, then undo the rename so the file
    // is exactly what the previous generation left behind.
    let stamp = {
        let store = SqliteStore::open(path_str).unwrap();
        let (session, main) = store.register_session(new_session()).await.unwrap();
        let dispatched = store
            .enqueue_send(&session.id, main, None, "swallowed twice", None)
            .await
            .unwrap();
        assert!(store.hold_send_for_release(dispatched.id).await.unwrap());
        let held = store.send(dispatched.id).await.unwrap().unwrap();
        let stamp = held.held_at.expect("the row is held before the downgrade");
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(5)).unwrap();
        stamp
    };
    assert_eq!(read_user_version(path_str), 5);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let session_id = SessionId::from("sess-1");
    let open = store.open_sends(&session_id).await.unwrap();
    assert_eq!(open.len(), 1, "the held row survives the rename");
    assert_eq!(open[0].status, SendStatus::Queued);
    assert_eq!(open[0].text, "swallowed twice");
    assert_eq!(
        open[0].held_at.as_deref(),
        Some(stamp.as_str()),
        "the marker moved with the column rather than being backfilled",
    );
    assert!(
        store.next_queued_send(&session_id).await.unwrap().is_none(),
        "so the row is still skipped by the automatic dispatch",
    );

    drop(store);
    assert_eq!(
        backup_files(dir.path()),
        ["v5.sqlite.bak-v5"],
        "a destructive step snapshots the database it is about to rewrite",
    );
}

/// A database written at version 6 — the generation before the session's
/// PR-origin column — is migrated forward on open: `pull_request_number`
/// arrives, the file is re-stamped, and the session that was already there
/// reads back with the column NULL. There is no backfill, so "this row predates
/// the column" and "this session was not started from a PR" are deliberately
/// the same value, and the navigator renders both as an empty slot.
#[tokio::test]
async fn a_v6_database_gains_pull_request_number_and_keeps_its_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v6.sqlite");
    let path_str = path.to_str().unwrap();

    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(6)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 6);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let session = store
        .session(&SessionId::from("sess-1"))
        .await
        .unwrap()
        .expect("the pre-existing session survives the migration");
    assert_eq!(session.cwd, "/work", "and keeps everything it had");
    assert_eq!(
        session.pull_request_number, None,
        "a row that predates the column reads NULL, never a fabricated number"
    );

    // The new column is usable: a spawn started from a PR records its number
    // and reads it straight back through the normal path.
    let (spawned, _main) = store
        .insert_spawning_session(SpawningSession {
            repository_display_name: Some("x7c1/delta"),
            pull_request_number: Some(138),
            ..spawning_session(&SessionId::from("sess-2"), "/work")
        })
        .await
        .unwrap();
    assert_eq!(spawned.pull_request_number, Some(138));
    assert_eq!(
        store
            .session(&SessionId::from("sess-2"))
            .await
            .unwrap()
            .unwrap()
            .pull_request_number,
        Some(138),
    );
}

/// A database written at version 7 — the generation before the thread's
/// denormalized recency column — is migrated forward on open: `last_activity_at`
/// arrives on `thread` and is *backfilled* from the messages already stored, so
/// a session that predates the column ranks its threads correctly from the very
/// first listing.
#[tokio::test]
async fn a_v7_database_gains_the_thread_recency_column_backfilled_from_its_messages() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v7.sqlite");
    let path_str = path.to_str().unwrap();

    let session_id = SessionId::from("sess-1");
    let message = |uuid: &str, thread_id, seq, created_at: &str| Message {
        uuid: MessageUuid::from(uuid),
        session_id: session_id.clone(),
        thread_id,
        role: Role::User,
        linear_parent_uuid: None,
        semantic_parent_uuid: None,
        prompt_id: None,
        seq,
        content_text: Some("hi".into()),
        content: vec![ContentBlock::Text { text: "hi".into() }],
        created_at: Some(created_at.to_owned()),
        model: None,
        git_branch: None,
        cwd: None,
        response_time_ms: None,
        provider_item_id: None,
    };
    let branch_id;
    let main_id;
    {
        let store = SqliteStore::open(path_str).unwrap();
        let (_session, main) = store.register_session(new_session()).await.unwrap();
        main_id = main;
        let branch = store
            .create_thread(&session_id, "branch", Some(main))
            .await
            .unwrap();
        branch_id = branch.id;
        store
            .upsert_messages(&[
                message("m-1", main, 0, "2026-01-01T00:00:00Z"),
                message("m-2", branch.id, 1, "2026-01-01T00:06:00Z"),
                message("m-3", main, 2, "2026-01-01T00:02:00Z"),
            ])
            .await
            .unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(7)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 7);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let threads = store.list_threads(&session_id).await.unwrap();
    let recency = |id| {
        threads
            .iter()
            .find(|t| t.id == id)
            .expect("the pre-existing thread survives the migration")
            .last_activity_at
            .clone()
    };
    assert_eq!(
        recency(main_id).as_deref(),
        Some("2026-01-01T00:02:00Z"),
        "each thread is backfilled from its own messages, not the session's",
    );
    assert_eq!(recency(branch_id).as_deref(), Some("2026-01-01T00:06:00Z"));

    // And the column keeps being maintained through the normal write path.
    store
        .upsert_messages(&[message("m-4", main_id, 3, "2026-01-01T00:09:00Z")])
        .await
        .unwrap();
    assert_eq!(
        store
            .thread(main_id)
            .await
            .unwrap()
            .unwrap()
            .last_activity_at
            .as_deref(),
        Some("2026-01-01T00:09:00Z"),
    );
}

/// A database written at version 8 — the generation before the session's
/// failure reason — is migrated forward on open: `failure_reason` arrives, the
/// file is re-stamped, and the session that was already there reads back with
/// the column NULL. There is no backfill, so "this row predates the column" and
/// "Delta never heard why this launch ended" are deliberately the same value,
/// which the failed session's screen renders as the same sentence.
#[tokio::test]
async fn a_v8_database_gains_failure_reason_and_keeps_its_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("v8.sqlite");
    let path_str = path.to_str().unwrap();

    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&downgrade_sql(8)).unwrap();
    }
    assert_eq!(read_user_version(path_str), 8);

    let store = SqliteStore::open(path_str).unwrap();
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let session = store
        .session(&SessionId::from("sess-1"))
        .await
        .unwrap()
        .expect("the pre-existing session survives the migration");
    assert_eq!(session.cwd, "/work", "and keeps everything it had");
    assert_eq!(
        session.failure_reason, None,
        "a row that predates the column reads NULL, never a fabricated cause"
    );

    // The new column is usable through the normal write path: a launch that
    // never bound records its cause with the status and reads it straight back.
    let failed_id = SessionId::from("sess-2");
    store
        .insert_spawning_session(spawning_session(&failed_id, "/work"))
        .await
        .unwrap();
    store
        .mark_session_failed(&failed_id, Some("git error: worktree add failed"))
        .await
        .unwrap();
    assert_eq!(
        store
            .session(&failed_id)
            .await
            .unwrap()
            .unwrap()
            .failure_reason
            .as_deref(),
        Some("git error: worktree add failed"),
    );
}

// The startup gate. The cases below are the contract from the compatibility
// policy doc (subdomain 1): a fresh DB is built by replaying the ladder and
// stamped current; a current DB opens with nothing applied; a pre-gate v0.1.0
// DB, a DB stamped below the ladder's baseline, and a DB from a newer binary
// are all refused with an error naming `make reset`.

/// Read the on-disk `PRAGMA user_version` from a freshly-opened connection,
/// so the gate's effect on a file can be observed independently of the store
/// (which holds its own connection behind an async mutex).
fn read_user_version(path: &str) -> u32 {
    let conn = rusqlite::Connection::open(path).unwrap();
    conn.query_row("PRAGMA user_version", [], |row| row.get(0))
        .unwrap()
}

/// Every `delta.db.bak-*` snapshot sitting next to the database.
fn backup_files(dir: &std::path::Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.contains(".bak-v"))
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn schema_gate_stamps_a_fresh_database_with_the_current_version() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("fresh.sqlite");
    let path_str = path.to_str().unwrap();

    // Sanity: the file does not exist yet, so the open is genuinely creating
    // it. `user_version` defaults to 0 on a brand-new SQLite file.
    assert!(!path.exists());

    let store = SqliteStore::open(path_str).unwrap();
    // The store works as usual — the whole ladder replayed, so the schema is
    // there.
    store.register_session(new_session()).await.unwrap();
    drop(store);

    // The replay runs the ladder's destructive steps too, but over nothing
    // that could be lost: an install must not find a snapshot of an empty
    // database sitting next to its brand-new one.
    assert!(
        backup_files(dir.path()).is_empty(),
        "a fresh database is never snapshotted: {:?}",
        backup_files(dir.path()),
    );

    // The last step stamped the file current, so a re-open takes the match path.
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);
    let reopened = SqliteStore::open(path_str).unwrap();
    let again = reopened.session(&SessionId::from("sess-1")).await.unwrap();
    assert!(again.is_some(), "the stamped DB re-opens normally");
}

/// A database already at the current version must be opened with nothing
/// applied: no step runs, no snapshot is written, and the stamp is left alone.
/// This is what makes the migration machinery safe to land inert.
#[tokio::test]
async fn schema_gate_opens_a_current_database_without_applying_anything() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("current.sqlite");
    let path_str = path.to_str().unwrap();

    // First open replays the ladder; a second open is the match branch.
    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
    }
    assert_eq!(read_user_version(path_str), crate::SCHEMA_VERSION);

    let store = SqliteStore::open(path_str).unwrap();
    let session = store
        .session(&SessionId::from("sess-1"))
        .await
        .unwrap()
        .expect("the registered session survives a re-open");
    assert_eq!(session.id.as_str(), "sess-1");
    drop(store);

    assert_eq!(
        read_user_version(path_str),
        crate::SCHEMA_VERSION,
        "the version is not rewritten on the match path"
    );
    assert!(
        backup_files(dir.path()).is_empty(),
        "an up-to-date database is never snapshotted: {:?}",
        backup_files(dir.path()),
    );
}

/// A `user_version = 0` database that already has delta's tables predates the
/// gate entirely. Its real shape is unknown, so the baseline cannot be replayed
/// onto it and there is no version to migrate forward from: refuse to open,
/// naming `make reset`.
#[tokio::test]
async fn schema_gate_refuses_a_pre_gate_v0_1_0_database() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("legacy.sqlite");
    let path_str = path.to_str().unwrap();

    // Build a "shipped-as-v0.1.0" DB: open it through the store, write some
    // overlay state, then reset `user_version` to 0 so the file looks exactly
    // like one created before the gate landed. The `session` table is present,
    // which is the marker the refusal keys off.
    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch("PRAGMA user_version = 0").unwrap();
    }
    assert_eq!(read_user_version(path_str), 0);

    let err = match SqliteStore::open(path_str) {
        Ok(_) => panic!("expected an unstamped overlay to be refused"),
        Err(err) => err,
    };
    assert!(
        matches!(err, crate::Error::UnstampedOverlay),
        "expected UnstampedOverlay, got {err:?}"
    );
    // The error's `Display` is what reaches the user — it must name
    // `make reset` so the remediation is obvious without consulting docs.
    let rendered = err.to_string();
    assert!(
        rendered.contains("make reset"),
        "error message must name `make reset`: {rendered}"
    );

    // Nothing was written on the way out: the refusal happens before any step.
    assert_eq!(read_user_version(path_str), 0);
    assert!(backup_files(dir.path()).is_empty());
}

/// A database stamped *below* the ladder's oldest step — v0.2.x and v0.3.0 both
/// shipped stamping 1 — has no step that carries it forward, because those
/// generations were squashed into the baseline rather than reconstructed.
/// Replaying the baseline over it would apply nothing (`IF NOT EXISTS` over
/// tables that already exist) and then stamp the older shape as current, so the
/// gate refuses it instead, naming `make reset`.
#[tokio::test]
async fn schema_gate_refuses_a_database_older_than_the_ladders_baseline() {
    let baseline = crate::migrations::registry()[0].to_version;
    assert!(
        baseline > 1,
        "this case only exists while the ladder starts above 1",
    );
    let stale = baseline - 1;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("stale.sqlite");
    let path_str = path.to_str().unwrap();

    // Build a database with delta's tables and stamp it one generation below the
    // baseline, the way a v0.3.0 overlay reaches this binary.
    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        conn.execute_batch(&format!("PRAGMA user_version = {stale}"))
            .unwrap();
    }

    let err = match SqliteStore::open(path_str) {
        Ok(_) => panic!("expected a pre-baseline overlay to be refused"),
        Err(err) => err,
    };
    match &err {
        crate::Error::PreBaselineOverlay {
            found,
            baseline: reported,
        } => {
            assert_eq!(*found, stale);
            assert_eq!(*reported, baseline);
        }
        other => panic!("expected PreBaselineOverlay, got {other:?}"),
    }
    let rendered = err.to_string();
    assert!(
        rendered.contains("make reset"),
        "error message must name `make reset`: {rendered}"
    );

    // Nothing was written on the way out — above all, the file was not stamped
    // current while still carrying its older shape.
    assert_eq!(read_user_version(path_str), stale);
    assert!(backup_files(dir.path()).is_empty());
}

/// A database stamped *above* this binary's version was written by a newer
/// delta. The ladder only runs forward, so this stays a hard refusal.
#[tokio::test]
async fn schema_gate_refuses_a_database_from_a_newer_binary() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("future.sqlite");
    let path_str = path.to_str().unwrap();

    {
        let store = SqliteStore::open(path_str).unwrap();
        store.register_session(new_session()).await.unwrap();
        let conn = store.conn.lock().await;
        let foreign = crate::SCHEMA_VERSION + 1;
        conn.execute_batch(&format!("PRAGMA user_version = {foreign}"))
            .unwrap();
    }

    let err = match SqliteStore::open(path_str) {
        Ok(_) => panic!("expected a newer version to be refused"),
        Err(err) => err,
    };
    match &err {
        crate::Error::SchemaMismatch { found, expected } => {
            assert_eq!(*expected, crate::SCHEMA_VERSION);
            assert_eq!(*found, crate::SCHEMA_VERSION + 1);
        }
        other => panic!("expected SchemaMismatch, got {other:?}"),
    }
    let rendered = err.to_string();
    assert!(
        rendered.contains("make reset"),
        "error message must name `make reset`: {rendered}"
    );
}
