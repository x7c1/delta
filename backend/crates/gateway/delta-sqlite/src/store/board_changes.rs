//! The recorded board changes and the sessions' cursors over them.

use rusqlite::{params, OptionalExtension};

use delta_model::{BoardId, OpDescription, SessionId};
use delta_usecase::{
    BoardChangeAuthor, BoardChangesRead, RecordedBoardChange, FIRST_READ_BOARD_CHANGES,
    KEPT_BOARD_CHANGES,
};

use crate::board_change_record::{decode_op, encode_op};
use crate::error::Error;
use crate::time::now_iso8601;

use super::SqliteStore;

/// The `board_change.author` value of `author`.
fn author_text(author: BoardChangeAuthor) -> &'static str {
    match author {
        BoardChangeAuthor::Agent => "agent",
        BoardChangeAuthor::Person => "person",
    }
}

/// A `board_change.author` value read back. The column's `CHECK` admits
/// only the two.
fn author_of(text: &str) -> Result<BoardChangeAuthor, Error> {
    match text {
        "agent" => Ok(BoardChangeAuthor::Agent),
        "person" => Ok(BoardChangeAuthor::Person),
        other => Err(Error::Decode(delta_model::Error::InvalidVariant {
            kind: "board change author",
            value: other.to_owned(),
        })),
    }
}

impl SqliteStore {
    pub(super) async fn record_board_changes(
        &self,
        board_id: &BoardId,
        session_id: &SessionId,
        author: BoardChangeAuthor,
        ops: &[OpDescription],
    ) -> std::result::Result<(), delta_usecase::Error> {
        let encoded = ops
            .iter()
            .map(encode_op)
            .collect::<Result<Vec<_>, _>>()
            .map_err(Error::Encode)?;
        let recorded_at = now_iso8601();
        let mut conn = self.conn.lock().await;
        let tx = conn.transaction().map_err(Error::from)?;
        for op in &encoded {
            tx.execute(
                "INSERT INTO board_change (board_id, session_id, author, recorded_at, op)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    board_id.as_str(),
                    session_id.as_str(),
                    author_text(author),
                    recorded_at,
                    op
                ],
            )
            .map_err(Error::from)?;
        }
        tx.execute(
            "DELETE FROM board_change
             WHERE board_id = ?1
               AND seq NOT IN (SELECT seq FROM board_change WHERE board_id = ?1
                               ORDER BY seq DESC LIMIT ?2)",
            params![board_id.as_str(), KEPT_BOARD_CHANGES as i64],
        )
        .map_err(Error::from)?;
        tx.commit().map_err(Error::from)?;
        Ok(())
    }

    pub(super) async fn read_board_changes(
        &self,
        session_id: &SessionId,
        board_id: &BoardId,
        include_agent: bool,
    ) -> std::result::Result<BoardChangesRead, delta_usecase::Error> {
        let mut conn = self.conn.lock().await;
        let tx = conn.transaction().map_err(Error::from)?;
        let cursor: Option<i64> = tx
            .query_row(
                "SELECT seen_seq FROM board_change_cursor WHERE session_id = ?1 AND board_id = ?2",
                params![session_id.as_str(), board_id.as_str()],
                |row| row.get(0),
            )
            .optional()
            .map_err(Error::from)?;
        // A first read takes one more than it answers, to tell whether any
        // were left out; a later one takes all (`LIMIT -1`).
        let limit = match cursor {
            None => FIRST_READ_BOARD_CHANGES as i64 + 1,
            Some(_) => -1,
        };
        let rows = {
            let mut stmt = tx
                .prepare(
                    "SELECT recorded_at, session_id, author, op FROM board_change
                     WHERE board_id = ?1 AND seq > ?2 AND (?3 OR author = 'person')
                     ORDER BY seq DESC LIMIT ?4",
                )
                .map_err(Error::from)?;
            let rows = stmt
                .query_map(
                    params![board_id.as_str(), cursor.unwrap_or(0), include_agent, limit],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                        ))
                    },
                )
                .map_err(Error::from)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(Error::from)?;
            rows
        };
        let truncated = cursor.is_none() && rows.len() > FIRST_READ_BOARD_CHANGES;
        let taken = if truncated {
            FIRST_READ_BOARD_CHANGES
        } else {
            rows.len()
        };
        let mut changes = Vec::with_capacity(rows.len());
        for (recorded_at, session, author, op) in rows.into_iter().take(taken) {
            changes.push(RecordedBoardChange {
                recorded_at,
                session_id: session.into(),
                author: author_of(&author)?,
                op: decode_op(&op).map_err(Error::StoredJson)?,
            });
        }
        changes.reverse();
        let newest: Option<i64> = tx
            .query_row(
                "SELECT MAX(seq) FROM board_change WHERE board_id = ?1",
                params![board_id.as_str()],
                |row| row.get(0),
            )
            .map_err(Error::from)?;
        if let Some(newest) = newest {
            tx.execute(
                "INSERT INTO board_change_cursor (session_id, board_id, seen_seq)
                 VALUES (?1, ?2, ?3)
                 ON CONFLICT (session_id, board_id) DO UPDATE SET seen_seq = excluded.seen_seq",
                params![session_id.as_str(), board_id.as_str(), newest],
            )
            .map_err(Error::from)?;
        }
        tx.commit().map_err(Error::from)?;
        Ok(BoardChangesRead { changes, truncated })
    }

    pub(super) async fn unread_board_changes(
        &self,
        session_id: &SessionId,
        board_id: &BoardId,
    ) -> std::result::Result<u64, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        // The count stops one past what a first read answers: the subquery's
        // `LIMIT` keeps the database from counting a long history in full.
        let unread: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM (
                     SELECT 1 FROM board_change
                     WHERE board_id = ?2 AND author = 'person'
                       AND seq > COALESCE((SELECT seen_seq FROM board_change_cursor
                                           WHERE session_id = ?1 AND board_id = ?2), 0)
                     LIMIT ?3)",
                params![
                    session_id.as_str(),
                    board_id.as_str(),
                    FIRST_READ_BOARD_CHANGES as i64 + 1
                ],
                |row| row.get(0),
            )
            .map_err(Error::from)?;
        Ok(unread.max(0) as u64)
    }
}
