//! The `board_thread` and `board_comment` tables: the comment threads a
//! person and the agent hold about one node or one edge of a board.
//!
//! `board_thread` holds one row per thread, keyed by its minted id and, like
//! `board_change`, belonging to a board by the board's own id (the `id` in
//! its `.board.json` file), so a renamed or moved board keeps its threads.
//! The target is named by kind and id and is not checked against any file:
//! the same board can differ between worktrees and branches, so a reader
//! leaves out the threads whose target is not on the board it reads.
//!
//! `board_comment` holds one row per comment and cascades on its thread's
//! delete. Like `board_change` it names the session it was written from
//! without a foreign key, so a thread outlives the sessions that wrote in it.
//!
//! **Column notes.**
//!
//! - `board_thread.id` is `t-` and a minted token, unique across boards.
//! - `board_comment.seq` orders the comments: of one thread, and across
//!   threads for "written in most recently". `AUTOINCREMENT` keeps a deleted
//!   comment's `seq` from being handed out again.
//! - `author` is who wrote the comment, `agent` or `person`.
//! - `body` is the comment as given, never empty; its upper bound on length
//!   is the model's `MAX_COMMENT_BODY_CHARS`, checked before it is written.

use super::Step;

/// The comment tables' history: created at v15.
pub(super) const STEPS: &[Step] = &[Step::additive(
    15,
    "\
CREATE TABLE IF NOT EXISTS board_thread (
  id          TEXT PRIMARY KEY CHECK (id LIKE 't-%'),
  board_id    TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('node', 'edge')),
  target_id   TEXT NOT NULL,
  started_at  TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS ix_board_thread_board ON board_thread (board_id);
CREATE TABLE IF NOT EXISTS board_comment (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id  TEXT NOT NULL REFERENCES board_thread(id) ON DELETE CASCADE,
  author     TEXT NOT NULL CHECK (author IN ('agent', 'person')),
  session_id TEXT NOT NULL,
  body       TEXT NOT NULL CHECK (length(body) > 0),
  written_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS ix_board_comment_thread ON board_comment (thread_id, seq);",
)];
