//! The `board_discussion` and `board_comment` tables: the discussions a
//! person and the agent hold about one node, edge, lane or group of a
//! board.
//!
//! `board_discussion` holds one row per discussion, keyed by its minted id
//! and, like `board_change`, belonging to a board by the board's own id (the
//! `id` in its `.board.json` file), so a renamed or moved board keeps its
//! discussions. The target is named by kind and id and is not checked against
//! any file: the same board can differ between worktrees and branches, so a
//! reader leaves out the discussions whose target is not on the board it
//! reads.
//!
//! `board_comment` holds one row per comment and cascades on its discussion's
//! delete. Like `board_change` it names the session it was written from
//! without a foreign key, so a discussion outlives the sessions that wrote in
//! it.
//!
//! Up to v23 a discussion was called a thread — the table `board_thread` and
//! the column `board_comment.thread_id` — the word for a branch of a
//! session's conversation. v24 renames both, so the steps before it use the
//! old names.
//!
//! **Column notes.**
//!
//! - `board_discussion.id` is `t-` and a minted token, unique across boards.
//!   The prefix is older than the name: past conversations contain these ids.
//! - `board_discussion.target_kind` is what kind of thing `target_id` names on
//!   the board, as the store writes `CommentTarget`. Unlike other value
//!   domains it is not pinned with a `CHECK`: boards gain kinds of things to
//!   talk about, and SQLite can only change a `CHECK` by rebuilding both
//!   tables. A reader leaves out a discussion of a kind it does not know.
//! - `board_comment.seq` orders the comments: of one discussion, and across
//!   discussions for "written in most recently". `AUTOINCREMENT` keeps a
//!   deleted comment's `seq` from being handed out again.
//! - `author` is who wrote the comment, `agent` or `person`.
//! - `body` is the comment as given, never empty; its upper bound on length
//!   is the model's `MAX_COMMENT_BODY_CHARS`, checked before it is written.
//! - `board_discussion.person_read_seq` (v16) is the `seq` of the newest
//!   comment of the discussion the person has read; `NULL` when they have read
//!   none. One person uses a Delta server, so one column holds what they have
//!   read. A discussion is unread for them while it holds an agent's comment
//!   above it; writing a comment, or marking the discussion read, moves it to
//!   the discussion's newest comment.
//! - `board_discussion.resolved_at` (v23) is when the person resolved the
//!   discussion, as ISO-8601 UTC text; `NULL` while it is unresolved. Only the
//!   person resolves and reopens a discussion; an agent's comment in a
//!   resolved discussion sets it back to `NULL`, so an answer is never left
//!   where the person does not look.

use super::Step;

/// Builds `board_thread` again with `$target_kind` as its `target_kind` column,
/// since SQLite cannot change a `CHECK`, and `board_comment` with it: dropping a
/// table deletes its rows first, which would cascade to the comments of every
/// thread. The comments are therefore copied to a table that refers to the new
/// threads, and the old comments dropped before the old threads. Renaming the
/// new threads takes the reference along. The comments keep their `seq`, and the
/// highest one ever handed out is carried over.
///
/// It names the columns `board_thread` had up to v22, for the steps at v18
/// and v19; a rebuild above v23 has to carry `resolved_at` too, and one above
/// v24 to use the names of `board_discussion`.
macro_rules! rebuild_with_target_kind {
    ($target_kind:literal) => {
        concat!(
            "\
CREATE TABLE board_thread_rebuilt (
  id              TEXT PRIMARY KEY CHECK (id LIKE 't-%'),
  board_id        TEXT NOT NULL,
  ",
            $target_kind,
            ",
  target_id       TEXT NOT NULL,
  started_at      TEXT NOT NULL,
  person_read_seq INTEGER
) STRICT;
INSERT INTO board_thread_rebuilt (id, board_id, target_kind, target_id, started_at, person_read_seq)
  SELECT id, board_id, target_kind, target_id, started_at, person_read_seq FROM board_thread;
CREATE TABLE board_comment_rebuilt (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id  TEXT NOT NULL REFERENCES board_thread_rebuilt(id) ON DELETE CASCADE,
  author     TEXT NOT NULL CHECK (author IN ('agent', 'person')),
  session_id TEXT NOT NULL,
  body       TEXT NOT NULL CHECK (length(body) > 0),
  written_at TEXT NOT NULL
) STRICT;
INSERT INTO board_comment_rebuilt (seq, thread_id, author, session_id, body, written_at)
  SELECT seq, thread_id, author, session_id, body, written_at FROM board_comment;
DELETE FROM sqlite_sequence WHERE name = 'board_comment_rebuilt';
INSERT INTO sqlite_sequence (name, seq)
  SELECT 'board_comment_rebuilt', seq FROM sqlite_sequence WHERE name = 'board_comment';
DROP TABLE board_comment;
DROP TABLE board_thread;
ALTER TABLE board_thread_rebuilt RENAME TO board_thread;
ALTER TABLE board_comment_rebuilt RENAME TO board_comment;
CREATE INDEX ix_board_thread_board ON board_thread (board_id);
CREATE INDEX ix_board_comment_thread ON board_comment (thread_id, seq);"
        )
    };
}

/// The comment tables' history: created at v15, what the person has read of
/// each thread at v16, threads about a lane at v18, no fixed set of kinds
/// from v19, resolved threads at v23, and threads renamed to discussions at
/// v24.
pub(super) const STEPS: &[Step] = &[
    Step::additive(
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
    ),
    // v16: what the person has read. Nullable with no default, so every
    // existing thread reads "nothing read" — and a thread whose comments are
    // all the person's own is still read, since only an agent's comment above
    // the mark makes a thread unread.
    Step::additive(
        16,
        "ALTER TABLE board_thread ADD COLUMN person_read_seq INTEGER;",
    ),
    // v18: a thread may be about a lane.
    Step::destructive(
        18,
        rebuild_with_target_kind!(
            "target_kind TEXT NOT NULL CHECK (target_kind IN ('node', 'edge', 'lane'))"
        ),
    ),
    // v19: the kinds are the model's to name, so that a new one needs no
    // rebuild.
    Step::destructive(
        19,
        rebuild_with_target_kind!("target_kind TEXT NOT NULL CHECK (length(target_kind) > 0)"),
    ),
    // v23: when the person resolved a thread. Nullable with no default, so
    // every existing thread reads unresolved, as no earlier version could
    // resolve one.
    Step::additive(23, "ALTER TABLE board_thread ADD COLUMN resolved_at TEXT;"),
    // v24: threads become discussions, in name only. SQLite carries the
    // foreign key and its cascade over to the new names, but cannot rename an
    // index, so both are built again. No row is lost; the step is destructive
    // because an older binary cannot read the new names.
    Step::destructive(
        24,
        "\
DROP INDEX ix_board_thread_board;
DROP INDEX ix_board_comment_thread;
ALTER TABLE board_thread RENAME TO board_discussion;
ALTER TABLE board_comment RENAME COLUMN thread_id TO discussion_id;
CREATE INDEX ix_board_discussion_board ON board_discussion (board_id);
CREATE INDEX ix_board_comment_discussion ON board_comment (discussion_id, seq);",
    ),
];
