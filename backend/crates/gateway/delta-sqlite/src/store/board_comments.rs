//! The discussions on boards and their comments.

use rusqlite::{params, OptionalExtension, Transaction};
use tracing::debug;

use delta_model::{BoardId, CommentAuthor, CommentTarget, DiscussionId};
use delta_usecase::{DiscussionRead, DiscussionSummary, NewComment, StoredComment};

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

/// The `board_discussion.target_kind` and `target_id` values of `target`.
fn target_columns(target: &CommentTarget) -> (&'static str, &str) {
    match target {
        CommentTarget::Node(id) => ("node", id.as_str()),
        CommentTarget::Edge(id) => ("edge", id.as_str()),
        CommentTarget::Lane(id) => ("lane", id.as_str()),
        CommentTarget::Group(id) => ("group", id.as_str()),
    }
}

/// A target read back from `board_discussion`, or `None` when it is of a kind
/// this build does not know: the column admits any, so that a new kind needs no
/// migration, and a newer build may have written one here.
fn target_of(kind: &str, id: String) -> Option<CommentTarget> {
    match kind {
        "node" => Some(CommentTarget::Node(id.into())),
        "edge" => Some(CommentTarget::Edge(id.into())),
        "lane" => Some(CommentTarget::Lane(id.into())),
        "group" => Some(CommentTarget::Group(id.into())),
        other => {
            debug!(kind = other, "left out a discussion of an unknown kind");
            None
        }
    }
}

/// Write `comment` at the end of the discussion `discussion_id`. A person's
/// comment also marks the discussion read by them up to it: what they wrote
/// they have read, and they wrote it after reading what came before. An agent's
/// comment reopens the discussion if it is resolved, so that its answer is not
/// left where the person does not look.
fn insert_comment(
    tx: &Transaction<'_>,
    discussion_id: &DiscussionId,
    comment: NewComment<'_>,
    written_at: &str,
) -> Result<(), Error> {
    tx.execute(
        "INSERT INTO board_comment (discussion_id, author, session_id, body, written_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            discussion_id.as_str(),
            author_text(comment.author),
            comment.session_id.as_str(),
            comment.body.as_str(),
            written_at
        ],
    )?;
    match comment.author {
        CommentAuthor::Person => {
            tx.execute(
                "UPDATE board_discussion SET person_read_seq = ?2 WHERE id = ?1",
                params![discussion_id.as_str(), tx.last_insert_rowid()],
            )?;
        }
        CommentAuthor::Agent => {
            tx.execute(
                "UPDATE board_discussion SET resolved_at = NULL WHERE id = ?1",
                params![discussion_id.as_str()],
            )?;
        }
    }
    Ok(())
}

impl SqliteStore {
    pub(super) async fn start_discussion(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        target: &CommentTarget,
        first: NewComment<'_>,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        let (kind, target_id) = target_columns(target);
        let started_at = now_iso8601();
        let mut conn = self.conn.lock().await;
        let tx = conn.transaction().map_err(Error::from)?;
        let inserted = tx
            .execute(
                "INSERT INTO board_discussion (id, board_id, target_kind, target_id, started_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (id) DO NOTHING",
                params![
                    discussion_id.as_str(),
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
        insert_comment(&tx, discussion_id, first, &started_at)?;
        tx.commit().map_err(Error::from)?;
        Ok(true)
    }

    pub(super) async fn add_comment(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        comment: NewComment<'_>,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        let written_at = now_iso8601();
        let mut conn = self.conn.lock().await;
        let tx = conn.transaction().map_err(Error::from)?;
        let found = tx
            .query_row(
                "SELECT 1 FROM board_discussion WHERE id = ?1 AND board_id = ?2",
                params![discussion_id.as_str(), board_id.as_str()],
                |_| Ok(()),
            )
            .optional()
            .map_err(Error::from)?;
        if found.is_none() {
            return Ok(false);
        }
        insert_comment(&tx, discussion_id, comment, &written_at)?;
        tx.commit().map_err(Error::from)?;
        Ok(true)
    }

    pub(super) async fn discussions(
        &self,
        board_id: &BoardId,
    ) -> std::result::Result<Vec<DiscussionSummary>, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        let mut stmt = conn
            .prepare(
                "SELECT d.id, d.target_kind, d.target_id, d.started_at,
                        (SELECT COUNT(*) FROM board_comment c WHERE c.discussion_id = d.id),
                        last.author, last.written_at,
                        EXISTS (SELECT 1 FROM board_comment c
                                WHERE c.discussion_id = d.id AND c.author = 'agent'
                                  AND c.seq > COALESCE(d.person_read_seq, 0)),
                        d.resolved_at IS NOT NULL
                 FROM board_discussion d
                 JOIN board_comment last
                   ON last.seq = (SELECT MAX(seq) FROM board_comment c WHERE c.discussion_id = d.id)
                 WHERE d.board_id = ?1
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
        let mut discussions = Vec::with_capacity(rows.len());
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
            discussions.push(DiscussionSummary {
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
        Ok(discussions)
    }

    pub(super) async fn discussion(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
    ) -> std::result::Result<Option<DiscussionRead>, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        let discussion = conn
            .query_row(
                "SELECT target_kind, target_id, started_at, resolved_at IS NOT NULL
                 FROM board_discussion
                 WHERE id = ?1 AND board_id = ?2",
                params![discussion_id.as_str(), board_id.as_str()],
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
        let Some((kind, target_id, started_at, resolved)) = discussion else {
            return Ok(None);
        };
        let Some(target) = target_of(&kind, target_id) else {
            return Ok(None);
        };
        let mut stmt = conn
            .prepare(
                "SELECT author, session_id, body, written_at FROM board_comment
                 WHERE discussion_id = ?1 ORDER BY seq",
            )
            .map_err(Error::from)?;
        let rows = stmt
            .query_map(params![discussion_id.as_str()], |row| {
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
        Ok(Some(DiscussionRead {
            id: discussion_id.clone(),
            target,
            started_at,
            comments,
            resolved,
        }))
    }

    pub(super) async fn mark_discussion_read(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        let conn = self.conn.lock().await;
        let updated = conn
            .execute(
                "UPDATE board_discussion
                 SET person_read_seq =
                   (SELECT MAX(seq) FROM board_comment c WHERE c.discussion_id = board_discussion.id)
                 WHERE id = ?1 AND board_id = ?2",
                params![discussion_id.as_str(), board_id.as_str()],
            )
            .map_err(Error::from)?;
        Ok(updated > 0)
    }

    pub(super) async fn set_discussion_resolved(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        resolved: bool,
    ) -> std::result::Result<bool, delta_usecase::Error> {
        // Resolving again keeps the time it was first resolved.
        let resolved_at = resolved.then(now_iso8601);
        let conn = self.conn.lock().await;
        let updated = conn
            .execute(
                "UPDATE board_discussion
                 SET resolved_at = CASE WHEN ?3 IS NULL THEN NULL
                                        ELSE COALESCE(resolved_at, ?3) END
                 WHERE id = ?1 AND board_id = ?2",
                params![discussion_id.as_str(), board_id.as_str(), resolved_at],
            )
            .map_err(Error::from)?;
        Ok(updated > 0)
    }
}
