//! The forward migrations of v4 and v5, which added the `prompt_template`
//! table and `launch_option.builtin_key`: the launch options a database already
//! registered survive both, as the user's own.

use delta_model::AgentProvider;

use super::super::super::SqliteStore;
use super::downgrade::downgrade_sql;
use super::read_user_version;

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
