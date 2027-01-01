//! The `board_seen` table: when each board id was last seen, so that what the
//! store keeps by a board's id can be removed once no board with that id has
//! been seen for a long time.
//!
//! `board_discussion` (and its `board_comment` rows; `board_thread` when v21
//! ran), `board_layout`, `board_change` and `board_change_cursor` are keyed by
//! the board's own id alone, and deleting a board's file removes none of them:
//! the same board may still exist on another branch or in another worktree. A
//! board id is seen when a listing finds a readable board with it, and when the
//! board is opened. At the server's start every board id not seen for the use
//! case's `UNSEEN_BOARD_RETENTION_DAYS` loses its rows in those tables and its
//! row here.
//!
//! Like `board_layout` it is not tied to a session (no foreign key).
//!
//! **Column notes.**
//!
//! - `board_id` is the board's own id (the `id` in its `.board.json` file).
//! - `seen_at` is when it was last seen, as ISO-8601 UTC text to the second.
//!   Marking an id seen again within a day keeps the time it has, so a pane
//!   revalidating every few seconds does not write each time.
//!
//! **v21 seeds it.** Every board id those tables hold when the step runs is
//! given a row seen at that moment: such rows have no seen time to go by, and
//! treating them as seen at the migration means nothing is removed right after
//! the update, only once the ids have gone unseen for the whole period from
//! then. The time is written in the form the store stamps
//! (`YYYY-MM-DDTHH:MM:SSZ`), so it compares as text with those it writes.

use super::Step;

/// The `board_seen` table's history: created and seeded at v21.
pub(super) const STEPS: &[Step] = &[Step::additive(
    21,
    "\
CREATE TABLE IF NOT EXISTS board_seen (
  board_id TEXT PRIMARY KEY,
  seen_at  TEXT NOT NULL
) STRICT;
INSERT OR IGNORE INTO board_seen (board_id, seen_at)
  SELECT board_id, strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM (
    SELECT board_id FROM board_thread
    UNION SELECT board_id FROM board_layout
    UNION SELECT board_id FROM board_change
    UNION SELECT board_id FROM board_change_cursor
  );",
)];
