//! The `board_layout` table: the last layout the board pane drew each board
//! with, so a reload draws the same picture.
//!
//! One row per board, keyed by the board's own id (the `id` in its
//! `.board.json` file). The id survives a rename and a branch switch, so the
//! layout follows the board, and every session and worktree showing the same
//! board shares the row. The board file itself stays free of positions: the
//! layout is Delta's, not the repository's.
//!
//! This table is session-independent (no foreign key, never cascaded). Rows of
//! boards whose files are gone are left, since nothing here can tell a deleted
//! board from one on a branch not checked out, until the board id has gone
//! unseen for the retention period (see `board_seen`).
//!
//! **Column notes.**
//!
//! - `engine` names the layout that produced the row, as the pane wrote it. It
//!   is stored and returned, never interpreted: a pane that lays boards out
//!   differently writes a new value and ignores rows it does not recognise.
//! - `layout` is the pane's layout as JSON text, opaque to Delta. The `CHECK`
//!   pins only that it is a JSON object; its size limit is the use case's.
//! - `updated_at` is stamped by every save; the last save wins.

use super::Step;

/// The `board_layout` table's history: created at v13.
pub(super) const STEPS: &[Step] = &[Step::additive(
    13,
    "\
CREATE TABLE IF NOT EXISTS board_layout (
  board_id   TEXT PRIMARY KEY,
  engine     TEXT NOT NULL,
  layout     TEXT NOT NULL CHECK (json_type(layout) = 'object'),
  updated_at TEXT NOT NULL
) STRICT;",
)];
