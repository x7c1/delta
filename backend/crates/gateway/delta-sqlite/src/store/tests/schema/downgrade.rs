//! The SQL that puts a current database back to how an older binary left it,
//! for the tests that open such a database and check it migrates forward.

use crate::migrations::UNDO_HELD_AT_RENAME;

/// SQL that undoes every ladder step above `version`, leaving a
/// current-generation database looking exactly like one an older binary left
/// behind — the starting point a "migrates forward" test needs.
///
/// One place rather than inline per test, so a new step is accounted for once.
/// Forgetting to extend it does not silently weaken a test: the re-migration
/// then re-applies a step whose effect is still present and fails loudly (a
/// duplicate column, a table that already exists).
pub(super) fn downgrade_sql(version: u32) -> String {
    let mut sql = String::new();
    // v24 renamed the comment tables' threads to discussions.
    if version < 24 {
        sql.push_str(
            "DROP INDEX ix_board_discussion_board;\n\
             DROP INDEX ix_board_comment_discussion;\n\
             ALTER TABLE board_discussion RENAME TO board_thread;\n\
             ALTER TABLE board_comment RENAME COLUMN discussion_id TO thread_id;\n\
             CREATE INDEX ix_board_thread_board ON board_thread (board_id);\n\
             CREATE INDEX ix_board_comment_thread ON board_comment (thread_id, seq);\n",
        );
    }
    // v23 added when the person resolved each discussion.
    if version < 23 {
        sql.push_str("ALTER TABLE board_thread DROP COLUMN resolved_at;\n");
    }
    // v22 added when each session was last opened.
    if version < 22 {
        sql.push_str("ALTER TABLE session DROP COLUMN opened_at;\n");
    }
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
    // v16 added what the person has read of each discussion.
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
