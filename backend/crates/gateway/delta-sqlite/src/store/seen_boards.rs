//! When each board id was last seen, and the removal of what the store keeps
//! for the ids not seen for a long time.

use rusqlite::params;

use delta_model::BoardId;
use delta_time::Instant;

use crate::error::Error;

use super::SqliteStore;

/// How old a recorded seen time must be, in days, before marking the board
/// seen again writes a new one. The retention period is tens of days, so a
/// time this far behind changes nothing, and a pane revalidating every few
/// seconds writes nothing.
const SEEN_REFRESH_DAYS: i64 = 1;

/// Every board id the [`ANNEX_TABLES`] keep something by.
const ANNEXED_BOARD_IDS: &str = "\
SELECT board_id FROM board_discussion
UNION SELECT board_id FROM board_layout
UNION SELECT board_id FROM board_change
UNION SELECT board_id FROM board_change_cursor";

/// The tables that keep data by a board's id, each keyed by `board_id`: what
/// [`SqliteStore::forget_unseen_boards`] removes for an unseen id.
/// `board_comment` rows go with their discussion.
const ANNEX_TABLES: &[&str] = &[
    "board_discussion",
    "board_layout",
    "board_change",
    "board_change_cursor",
];

impl SqliteStore {
    pub(super) async fn mark_boards_seen(
        &self,
        board_ids: &[BoardId],
    ) -> std::result::Result<(), delta_usecase::Error> {
        if board_ids.is_empty() {
            return Ok(());
        }
        let now = Instant::now();
        let seen_at = delta_model::iso8601_utc(now);
        // Out of range only at the very start of time, where every stored
        // time is newer anyway.
        let stale_before = now
            .checked_sub_days(SEEN_REFRESH_DAYS)
            .map_or_else(String::new, delta_model::iso8601_utc);
        let mut conn = self.conn.lock().await;
        let tx = conn.transaction().map_err(Error::from)?;
        {
            let mut stmt = tx
                .prepare(
                    "INSERT INTO board_seen (board_id, seen_at) VALUES (?1, ?2)
                     ON CONFLICT (board_id) DO UPDATE SET seen_at = excluded.seen_at
                     WHERE board_seen.seen_at < ?3",
                )
                .map_err(Error::from)?;
            for board_id in board_ids {
                stmt.execute(params![board_id.as_str(), seen_at, stale_before])
                    .map_err(Error::from)?;
            }
        }
        tx.commit().map_err(Error::from)?;
        Ok(())
    }

    pub(super) async fn forget_unseen_boards(
        &self,
        unseen_days: i64,
    ) -> std::result::Result<u64, delta_usecase::Error> {
        let now = Instant::now();
        // A period reaching past the supported range of time leaves nothing
        // unseen for that long.
        let Some(cutoff) = now.checked_sub_days(unseen_days) else {
            return Ok(0);
        };
        let cutoff = delta_model::iso8601_utc(cutoff);
        let mut conn = self.conn.lock().await;
        let tx = conn.transaction().map_err(Error::from)?;
        // An id with rows but no seen time counts as seen now, so nothing
        // is removed before it has gone unseen for the whole period.
        tx.execute(
            &format!(
                "INSERT OR IGNORE INTO board_seen (board_id, seen_at)
                 SELECT board_id, ?1 FROM ({ANNEXED_BOARD_IDS})"
            ),
            params![delta_model::iso8601_utc(now)],
        )
        .map_err(Error::from)?;
        for table in ANNEX_TABLES {
            tx.execute(
                &format!(
                    "DELETE FROM {table} WHERE board_id IN
                       (SELECT board_id FROM board_seen WHERE seen_at < ?1)"
                ),
                params![cutoff],
            )
            .map_err(Error::from)?;
        }
        let forgotten = tx
            .execute("DELETE FROM board_seen WHERE seen_at < ?1", params![cutoff])
            .map_err(Error::from)?;
        tx.commit().map_err(Error::from)?;
        Ok(u64::try_from(forgotten).unwrap_or(u64::MAX))
    }
}
