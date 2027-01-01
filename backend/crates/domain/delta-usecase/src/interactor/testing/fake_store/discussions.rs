//! The discussions on boards.

use delta_model::{BoardId, CommentAuthor, CommentTarget, DiscussionId};

use crate::error::Result;
use crate::ports::{DiscussionRead, DiscussionSummary, NewComment, StoredComment};

use super::{FakeStore, FAKE_CREATED_AT};

/// One discussion, mirroring a row of the SQL `board_discussion` table with its
/// `board_comment` rows.
pub(crate) struct FakeDiscussion {
    pub(crate) board_id: BoardId,
    pub(crate) discussion: DiscussionRead,
    /// The sequence number of its newest comment, across every discussion.
    pub(crate) last_seq: i64,
    /// The sequence number of its newest comment by the agent; 0 when it has
    /// none.
    pub(crate) last_agent_seq: i64,
    /// The `board_discussion.person_read_seq` column: the sequence number of
    /// the newest comment the person has read; 0 when none.
    pub(crate) person_read_seq: i64,
}

impl FakeDiscussion {
    /// Note the comment numbered `seq`, by `author`, as the discussion's
    /// newest. An agent's comment reopens the discussion.
    fn wrote(&mut self, seq: i64, author: CommentAuthor) {
        self.last_seq = seq;
        match author {
            CommentAuthor::Agent => {
                self.last_agent_seq = seq;
                self.discussion.resolved = false;
            }
            CommentAuthor::Person => self.person_read_seq = seq,
        }
    }
}

fn stored(comment: NewComment<'_>) -> StoredComment {
    StoredComment {
        author: comment.author,
        session_id: comment.session_id.clone(),
        body: comment.body.as_str().to_owned(),
        written_at: FAKE_CREATED_AT.to_owned(),
    }
}

impl FakeStore {
    pub(super) async fn start_discussion(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        target: &CommentTarget,
        first: NewComment<'_>,
    ) -> Result<bool> {
        let mut g = self.inner.lock().unwrap();
        if g.discussions
            .iter()
            .any(|row| &row.discussion.id == discussion_id)
        {
            return Ok(false);
        }
        g.next_comment_seq += 1;
        let seq = g.next_comment_seq;
        let mut row = FakeDiscussion {
            board_id: board_id.clone(),
            discussion: DiscussionRead {
                id: discussion_id.clone(),
                target: target.clone(),
                started_at: FAKE_CREATED_AT.to_owned(),
                comments: vec![stored(first)],
                resolved: false,
            },
            last_seq: 0,
            last_agent_seq: 0,
            person_read_seq: 0,
        };
        row.wrote(seq, first.author);
        g.discussions.push(row);
        Ok(true)
    }

    pub(super) async fn add_comment(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        comment: NewComment<'_>,
    ) -> Result<bool> {
        let mut g = self.inner.lock().unwrap();
        g.next_comment_seq += 1;
        let seq = g.next_comment_seq;
        let Some(row) = g
            .discussions
            .iter_mut()
            .find(|row| &row.board_id == board_id && &row.discussion.id == discussion_id)
        else {
            return Ok(false);
        };
        row.discussion.comments.push(stored(comment));
        row.wrote(seq, comment.author);
        Ok(true)
    }

    pub(super) async fn discussions(&self, board_id: &BoardId) -> Result<Vec<DiscussionSummary>> {
        let g = self.inner.lock().unwrap();
        let mut rows: Vec<&FakeDiscussion> = g
            .discussions
            .iter()
            .filter(|row| &row.board_id == board_id)
            .collect();
        rows.sort_by_key(|row| std::cmp::Reverse(row.last_seq));
        Ok(rows
            .into_iter()
            .map(|row| {
                let discussion = &row.discussion;
                let last = discussion
                    .comments
                    .last()
                    .expect("a discussion has a comment");
                DiscussionSummary {
                    id: discussion.id.clone(),
                    target: discussion.target.clone(),
                    started_at: discussion.started_at.clone(),
                    comments: discussion.comments.len() as u32,
                    last_author: last.author,
                    last_written_at: last.written_at.clone(),
                    unread_by_person: row.last_agent_seq > row.person_read_seq,
                    resolved: discussion.resolved,
                }
            })
            .collect())
    }

    pub(super) async fn discussion(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
    ) -> Result<Option<DiscussionRead>> {
        let g = self.inner.lock().unwrap();
        Ok(g.discussions
            .iter()
            .find(|row| &row.board_id == board_id && &row.discussion.id == discussion_id)
            .map(|row| row.discussion.clone()))
    }

    pub(super) async fn mark_discussion_read(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
    ) -> Result<bool> {
        let mut g = self.inner.lock().unwrap();
        let Some(row) = g
            .discussions
            .iter_mut()
            .find(|row| &row.board_id == board_id && &row.discussion.id == discussion_id)
        else {
            return Ok(false);
        };
        row.person_read_seq = row.last_seq;
        Ok(true)
    }

    pub(super) async fn set_discussion_resolved(
        &self,
        board_id: &BoardId,
        discussion_id: &DiscussionId,
        resolved: bool,
    ) -> Result<bool> {
        let mut g = self.inner.lock().unwrap();
        let Some(row) = g
            .discussions
            .iter_mut()
            .find(|row| &row.board_id == board_id && &row.discussion.id == discussion_id)
        else {
            return Ok(false);
        };
        row.discussion.resolved = resolved;
        Ok(true)
    }
}
