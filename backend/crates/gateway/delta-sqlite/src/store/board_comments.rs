//! The comment threads on boards and their comments.

use rusqlite::{params, OptionalExtension, Transaction};
use tracing::debug;

use delta_model::{BoardId, CommentAuthor, CommentTarget, CommentThreadId};
use delta_usecase::{CommentThreadRead, CommentThreadSummary, NewComment, StoredComment};

use crate::error::Error;
use crate::time::now_iso8601;

use super::SqliteStore;

/// The `board_comment.author` value of `author`.
fn author_text(author: CommentAuthor) -> &'static str {
    match author {
        CommentAuthor::Agent => "agent",
        CommentAuthor::Person => "person",
    }
}

/// A `board_comment.author` value read back. The column's `CHECK` admits
/// only the two.
fn author_of(text: &str) -> Result<CommentAuthor, Error> {
    match text {
        "agent" => Ok(CommentAuthor::Agent),
        "person" => Ok(CommentAuthor::Person),
        other => Err(Error::Decode(delta_model::Error::InvalidVariant {
            kind: "comment author",
            value: other.to_owned(),
        })),
    }
}

/// The `board_thread.target_kind` and `target_id` values of `target`.
fn target_columns(target: &CommentTarget) -> (&'static str, &str) {
    match target {
        CommentTarget::Node(id) => ("node", id.as_str()),
        CommentTarget::Edge(id) => ("edge", id.as_str()),
        CommentTarget::Lane(id) => ("lane", id.as_str()),
        CommentTarget::Group(id) => ("group", id.as_str()),
    }
}

/// A target read back from `board_thread`, or `None` when it is of a kind this
/// build does not know: the column admits any, so that a new kind needs no
/// migration, and a newer build may have written one here.
fn target_of(kind: &str, id: String) -> Option<CommentTarget> {
    match kind {
        "node" => Some(CommentTarget::Node(id.into())),
        "edge" => Some(CommentTarget::Edge(id.into())),
        "lane" => Some(CommentTarget::Lane(id.into())),
        "group" => Some(CommentTarget::Group(id.into())),
        other => {
            debug!(kind = other, "left out a comment thread of an unknown kind");
            None
        }
    }
}

/// Write `comment` at the end of the thread `thread_id`. A person's comment
/// also marks the thread read by them up to it: what they wrote they have
/// read, and they wrote it after reading what came before. An agent's
/// comment reopens the thread if it is resolved, so that its answer is not
/// left where the person does not look.
fn insert_comment(
    tx: &Transaction<'_>,
    thread_id: &CommentThreadId,
    comment: NewComment<'_>,
    written_at: &str,
) -> Result<(), Error> {
    tx.execute(
        "INSERT INTO board_comment (thread_id, author, session_id, body, written_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            thread_id.as_str(),
            author_text(comment.author),
            comment.session_id.as_str(),
            comment.body.as_str(),
            written_at
        ],
    )?;
    match comment.author {
        CommentAuthor::Person => {
            tx.execute(
                "UPDATE board_thread SET person_read_seq = ?2 WHERE id = ?1",
                params![thread_id.as_str(), tx.last_insert_rowid()],
            )?;
        }
        CommentAuthor::Agent => {
            tx.execute(
                "UPDATE board_thread SET resolved_at = NULL WHERE id = ?1",
                params![thread_id.as_str()],
            )?;
        }
    }
    Ok(())
}

impl SqliteStore {
    pub(super) async fn start_comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        target: &CommentTarget,
        first: NewComment<'_>,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        let (kind, target_id) = target_columns(target);
        let started_at = now_iso8601();
        let mut conn = self.conn.lock().await;
        let tx = conn.transaction().map_err(Error::from)?;
        let inserted = tx
            .execute(
                "INSERT INTO board_thread (id, board_id, target_kind, target_id, started_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (id) DO NOTHING",
                params![
                    thread_id.as_str(),
                    board_id.as_str(),
                    kind,
                    target_id,
                    started_at
                ],
            )
            .map_err(Error::from)?;
        if inserted == 0 {
            return Ok(false);
        }
        insert_comment(&tx, thread_id, first, &started_at)?;
        tx.commit().map_err(Error::from)?;
        Ok(true)
    }

    pub(super) async fn add_comment(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        comment: NewComment<'_>,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        let written_at = now_iso8601();
        let mut conn = self.conn.lock().await;
        let tx = conn.transaction().map_err(Error::from)?;
        let found = tx
            .query_row(
                "SELECT 1 FROM board_thread WHERE id = ?1 AND board_id = ?2",
                params![thread_id.as_str(), board_id.as_str()],
                |_| Ok(()),
            )
            .optional()
            .map_err(Error::from)?;
        if found.is_none() {
            return Ok(false);
        }
        insert_comment(&tx, thread_id, comment, &written_at)?;
        tx.commit().map_err(Error::from)?;
        Ok(true)
    }

    pub(super) async fn comment_threads(
        &self,
        board_id: &BoardId,
    ) -> std::result::Result<Vec<CommentThreadSummary>, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        let mut stmt = conn
            .prepare(
                "SELECT t.id, t.target_kind, t.target_id, t.started_at,
                        (SELECT COUNT(*) FROM board_comment c WHERE c.thread_id = t.id),
                        last.author, last.written_at,
                        EXISTS (SELECT 1 FROM board_comment c
                                WHERE c.thread_id = t.id AND c.author = 'agent'
                                  AND c.seq > COALESCE(t.person_read_seq, 0)),
                        t.resolved_at IS NOT NULL
                 FROM board_thread t
                 JOIN board_comment last
                   ON last.seq = (SELECT MAX(seq) FROM board_comment c WHERE c.thread_id = t.id)
                 WHERE t.board_id = ?1
                 ORDER BY last.seq DESC",
            )
            .map_err(Error::from)?;
        let rows = stmt
            .query_map(params![board_id.as_str()], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, i64>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                    row.get::<_, bool>(7)?,
                    row.get::<_, bool>(8)?,
                ))
            })
            .map_err(Error::from)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(Error::from)?;
        let mut threads = Vec::with_capacity(rows.len());
        for (
            id,
            kind,
            target_id,
            started_at,
            comments,
            last_author,
            last_written_at,
            unread,
            resolved,
        ) in rows
        {
            let Some(target) = target_of(&kind, target_id) else {
                continue;
            };
            threads.push(CommentThreadSummary {
                id: id.into(),
                target,
                started_at,
                comments: u32::try_from(comments).unwrap_or(u32::MAX),
                last_author: author_of(&last_author)?,
                last_written_at,
                unread_by_person: unread,
                resolved,
            });
        }
        Ok(threads)
    }

    pub(super) async fn comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
    ) -> std::result::Result<Option<CommentThreadRead>, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        let thread = conn
            .query_row(
                "SELECT target_kind, target_id, started_at, resolved_at IS NOT NULL
                 FROM board_thread
                 WHERE id = ?1 AND board_id = ?2",
                params![thread_id.as_str(), board_id.as_str()],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, bool>(3)?,
                    ))
                },
            )
            .optional()
            .map_err(Error::from)?;
        let Some((kind, target_id, started_at, resolved)) = thread else {
            return Ok(None);
        };
        let Some(target) = target_of(&kind, target_id) else {
            return Ok(None);
        };
        let mut stmt = conn
            .prepare(
                "SELECT author, session_id, body, written_at FROM board_comment
                 WHERE thread_id = ?1 ORDER BY seq",
            )
            .map_err(Error::from)?;
        let rows = stmt
            .query_map(params![thread_id.as_str()], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })
            .map_err(Error::from)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(Error::from)?;
        let mut comments = Vec::with_capacity(rows.len());
        for (author, session_id, body, written_at) in rows {
            comments.push(StoredComment {
                author: author_of(&author)?,
                session_id: session_id.into(),
                body,
                written_at,
            });
        }
        Ok(Some(CommentThreadRead {
            id: thread_id.clone(),
            target,
            started_at,
            comments,
            resolved,
        }))
    }

    pub(super) async fn mark_comment_thread_read(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        let updated = conn
            .execute(
                "UPDATE board_thread
                 SET person_read_seq =
                   (SELECT MAX(seq) FROM board_comment c WHERE c.thread_id = board_thread.id)
                 WHERE id = ?1 AND board_id = ?2",
                params![thread_id.as_str(), board_id.as_str()],
            )
            .map_err(Error::from)?;
        Ok(updated > 0)
    }

    pub(super) async fn set_comment_thread_resolved(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        resolved: bool,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        // Resolving again keeps the time it was first resolved.
        let resolved_at = resolved.then(now_iso8601);
        let conn = self.conn.lock().await;
        let updated = conn
            .execute(
                "UPDATE board_thread
                 SET resolved_at = CASE WHEN ?3 IS NULL THEN NULL
                                        ELSE COALESCE(resolved_at, ?3) END
                 WHERE id = ?1 AND board_id = ?2",
                params![thread_id.as_str(), board_id.as_str(), resolved_at],
            )
            .map_err(Error::from)?;
        Ok(updated > 0)
    }
}
