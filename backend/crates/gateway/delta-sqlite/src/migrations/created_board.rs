//! The `created_board` table: the boards Delta created, by working directory
//! and path, so the board listing can show a board it would not find by
//! walking the directory (one in a hidden directory such as `.tmp/`).
//!
//! One row per board file `POST /board/boards` wrote, keyed by the canonical
//! working directory of the session that created it and the board's path
//! relative to it. Like `board_layout` it is not tied to a session (no
//! foreign key): another session in the same directory lists the board too,
//! and deleting the session leaves it. A row whose file is gone, or is no
//! longer a regular file, is removed by the next listing of that directory.
//!
//! **Column notes.**
//!
//! - `workdir` is the absolute, canonical working directory, as the board API
//!   resolves every path of a request below it.
//! - `path` is the board's path below `workdir`, with `/` separators, as the
//!   request named it.
//! - `created_at` is stamped when the row is first written; recording the
//!   same board again keeps it.

use super::Step;

/// The `created_board` table's history: created at v17.
pub(super) const STEPS: &[Step] = &[Step::additive(
    17,
    "\
CREATE TABLE IF NOT EXISTS created_board (
  workdir    TEXT NOT NULL CHECK (workdir <> ''),
  path       TEXT NOT NULL CHECK (path <> ''),
  created_at TEXT NOT NULL,
  PRIMARY KEY (workdir, path)
) STRICT;",
)];
