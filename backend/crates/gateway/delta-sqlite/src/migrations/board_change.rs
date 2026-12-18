//! The `board_change` and `board_change_cursor` tables: every operation
//! applied to a board through Delta, by whom, and how far each session has
//! read them — so the agent can be told what a person changed on a board
//! since it last looked.
//!
//! `board_change` holds one row per operation, keyed like `board_layout` by
//! the board's own id (the `id` in its `.board.json` file), so a renamed or
//! moved board keeps its history. Like `board_layout` it is not tied to a
//! session (no foreign key): a deleted session's operations stay part of the
//! board's history. Recording keeps only a board's newest operations and
//! drops older ones (the limit is the use case's `KEPT_BOARD_CHANGES`).
//! Changes made outside Delta (an editor, a branch switch) are never here.
//!
//! `board_change_cursor` holds, per session and board, the `seq` of the
//! newest operation that session has read; it cascades on session delete
//! like every other child table.
//!
//! **Column notes.**
//!
//! - `seq` orders the operations: recorded in the order of their batch, a
//!   batch after the one before. `AUTOINCREMENT` keeps a dropped row's `seq`
//!   from being handed out again, so a cursor never points past a reused one.
//! - `author` is who made the change, as the `board_changed` event says it.
//! - `op` is the store's JSON record of what the operation did (its kind, the
//!   ids, and the labels and notes a reader needs); the `CHECK` pins only that
//!   it is a JSON object.

use super::Step;

/// The board-change tables' history: created at v14.
pub(super) const STEPS: &[Step] = &[Step::additive(
    14,
    "\
CREATE TABLE IF NOT EXISTS board_change (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  board_id    TEXT NOT NULL,
  session_id  TEXT NOT NULL,
  author      TEXT NOT NULL CHECK (author IN ('agent', 'person')),
  recorded_at TEXT NOT NULL,
  op          TEXT NOT NULL CHECK (json_type(op) = 'object')
) STRICT;
CREATE INDEX IF NOT EXISTS ix_board_change_board ON board_change (board_id, seq);
CREATE TABLE IF NOT EXISTS board_change_cursor (
  session_id TEXT NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  board_id   TEXT NOT NULL,
  seen_seq   INTEGER NOT NULL,
  PRIMARY KEY (session_id, board_id)
) STRICT;",
)];
