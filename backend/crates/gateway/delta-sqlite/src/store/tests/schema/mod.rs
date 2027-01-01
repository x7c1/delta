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
//! an older binary left it (see [`downgrade::downgrade_sql`]) is opened and
//! must come out current with its overlay intact — one test per generation the
//! ladder still carries, in the submodules grouped by what they check.

mod board_discussion_rename;
mod board_seen_seeding;
mod board_thread_resolution;
mod downgrade;
mod later_step;
mod launch_option_registry;
mod schema_gate;
mod send_hold_marker;
mod session_awaited_repository;
mod session_opened_at;
mod session_pane_columns;
mod session_pr_and_failure_columns;
mod subagent_launch_columns;
mod thread_recency_backfill;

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
