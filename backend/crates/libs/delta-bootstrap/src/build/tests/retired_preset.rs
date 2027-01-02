//! What [`build`](crate::build::build) does to a database that holds a launch
//! option Delta used to ship and no longer declares:
//! `claude:permission-mode-auto` ("Permission mode: auto",
//! `--permission-mode auto`), dropped because `claude` already starts in that
//! mode.
//!
//! No migration step is needed for it. At startup,
//! `reconcile_builtin_launch_options` deletes every shipped row whose key the
//! catalog no longer declares, and the one thing a person set on such a row,
//! its `default_enabled` flag, lives on the row and goes with it. Nothing else
//! in the overlay refers to a launch option: a session records no launch-option
//! ids (they travel only in the request that starts it, and a selected id that
//! is no longer registered is skipped at launch), and a prompt template is text
//! alone. So these tests check that deletion against a real database file in
//! each state an existing installation can be in.

use delta_model::{AgentProvider, LaunchOption};
use delta_sqlite::SqliteStore;
use delta_usecase::{
    LaunchOptionStore, NewSession, NullCommsLog, PromptTemplateStore, SessionRecordStore,
};

use super::database;
use crate::build::build;
use crate::build::testing::test_config;
use crate::Config;

/// The catalog key of the retired row.
const RETIRED_KEY: &str = "claude:permission-mode-auto";

/// Write the retired row as an earlier release materialized it.
async fn seed_retired_row(store: &SqliteStore) -> LaunchOption {
    store
        .upsert_builtin_launch_option(
            RETIRED_KEY,
            "Permission mode: auto",
            "--permission-mode",
            Some("auto"),
            AgentProvider::Claude,
        )
        .await
        .unwrap()
}

/// Boot against the database file, then read the registry back from it.
///
/// The interactor `build` returns is dropped inside this function, releasing
/// its connection before the file is opened again.
async fn boot_and_list(config: &Config) -> Vec<LaunchOption> {
    build(config, NullCommsLog::arc()).await.unwrap();
    SqliteStore::open(&database(config))
        .unwrap()
        .list_launch_options()
        .await
        .unwrap()
}

/// A fresh database never holds the row.
#[tokio::test]
async fn a_fresh_database_holds_no_permission_mode_auto_row() {
    let dir = tempfile::tempdir().unwrap();
    let listed = boot_and_list(&test_config(&dir)).await;

    assert!(
        listed
            .iter()
            .all(|row| row.builtin_key.as_deref() != Some(RETIRED_KEY)),
        "{listed:?}"
    );
    assert!(
        listed.iter().all(|row| row.name != "--permission-mode"),
        "nothing ships a `--permission-mode` row: {listed:?}"
    );
}

/// A database holding the shipped row, ticked as a default, loses the row and
/// with it the default: what is left is exactly what a fresh database holds,
/// none of it pre-checked, which is how the picker starts when no default is
/// set. A session and a prompt template written before the upgrade still load.
#[tokio::test]
async fn boot_retires_the_shipped_row_and_the_default_it_carried() {
    let dir = tempfile::tempdir().unwrap();
    let config = test_config(&dir);
    let fresh = {
        let fresh_dir = tempfile::tempdir().unwrap();
        boot_and_list(&test_config(&fresh_dir)).await
    };

    {
        let store = SqliteStore::open(&database(&config)).unwrap();
        let retired = seed_retired_row(&store).await;
        let ticked = store
            .set_launch_option_default_enabled(retired.id, true)
            .await
            .unwrap()
            .unwrap();
        assert!(ticked.default_enabled);
        store
            .register_session(NewSession {
                id: "sess-1".into(),
                cwd: "/work".into(),
                transcript_path: "/tmp/t.jsonl".into(),
                branch_at_launch: None,
                repo_root: None,
                repository_display_name: None,
            })
            .await
            .unwrap();
        store
            .create_prompt_template("merge", "once CI is green, merge")
            .await
            .unwrap();
    }

    let listed = boot_and_list(&config).await;

    assert!(
        listed
            .iter()
            .all(|row| row.builtin_key.as_deref() != Some(RETIRED_KEY)),
        "the retired row is gone: {listed:?}"
    );
    assert!(
        listed.iter().all(|row| !row.default_enabled),
        "no default is left behind: {listed:?}"
    );
    let shape = |rows: &[LaunchOption]| {
        rows.iter()
            .map(|row| (row.builtin_key.clone(), row.default_enabled))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        shape(&listed),
        shape(&fresh),
        "the registry is what a fresh database holds"
    );

    let store = SqliteStore::open(&database(&config)).unwrap();
    let session = store.session(&"sess-1".into()).await.unwrap();
    assert!(session.is_some(), "the session still loads");
    let templates = store.list_prompt_templates().await.unwrap();
    assert_eq!(templates.len(), 1, "the template still loads");
    assert_eq!(templates[0].label, "merge");
}

/// A `--permission-mode` row the person registered is theirs: it stays, with
/// its id and its default, beside the retired shipped row going.
#[tokio::test]
async fn boot_keeps_a_user_registered_permission_mode_row() {
    let dir = tempfile::tempdir().unwrap();
    let config = test_config(&dir);

    let (auto, plan) = {
        let store = SqliteStore::open(&database(&config)).unwrap();
        seed_retired_row(&store).await;
        let auto = store
            .create_launch_option(
                Some("mine"),
                "--permission-mode",
                Some("auto"),
                true,
                AgentProvider::Claude,
            )
            .await
            .unwrap();
        let plan = store
            .create_launch_option(
                None,
                "--permission-mode",
                Some("plan"),
                false,
                AgentProvider::Claude,
            )
            .await
            .unwrap();
        (auto, plan)
    };

    let listed = boot_and_list(&config).await;

    assert!(
        listed
            .iter()
            .all(|row| row.builtin_key.as_deref() != Some(RETIRED_KEY)),
        "{listed:?}"
    );
    let kept = |id: i64| {
        listed
            .iter()
            .find(|row| row.id == id)
            .unwrap_or_else(|| panic!("row {id} was removed: {listed:?}"))
    };
    assert_eq!(kept(auto.id), &auto, "kept as registered, default included");
    assert_eq!(kept(plan.id), &plan);
}
