//! The comment threads on boards.

use delta_model::{BoardId, CommentTarget, CommentThreadId};

use crate::error::Result;
use crate::ports::{CommentThreadRead, CommentThreadSummary, NewComment, StoredComment};

use super::{FakeStore, FAKE_CREATED_AT};

/// One thread, mirroring a row of the SQL `board_thread` table with its
/// `board_comment` rows.
pub(crate) struct FakeCommentThread {
    pub(crate) board_id: BoardId,
    pub(crate) thread: CommentThreadRead,
    /// The sequence number of its newest comment, across every thread.
    pub(crate) last_seq: i64,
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
    pub(super) async fn start_comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        target: &CommentTarget,
        first: NewComment<'_>,
    ) -> Result<bool> {
        let mut g = self.inner.lock().unwrap();
        if g.comment_threads
            .iter()
            .any(|row| &row.thread.id == thread_id)
        {
            return Ok(false);
        }
        g.next_comment_seq += 1;
        let last_seq = g.next_comment_seq;
        g.comment_threads.push(FakeCommentThread {
            board_id: board_id.clone(),
            thread: CommentThreadRead {
                id: thread_id.clone(),
                target: target.clone(),
                started_at: FAKE_CREATED_AT.to_owned(),
                comments: vec![stored(first)],
            },
            last_seq,
        });
        Ok(true)
    }

    pub(super) async fn add_comment(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
        comment: NewComment<'_>,
    ) -> Result<bool> {
        let mut g = self.inner.lock().unwrap();
        g.next_comment_seq += 1;
        let seq = g.next_comment_seq;
        let Some(row) = g
            .comment_threads
            .iter_mut()
            .find(|row| &row.board_id == board_id && &row.thread.id == thread_id)
        else {
            return Ok(false);
        };
        row.thread.comments.push(stored(comment));
        row.last_seq = seq;
        Ok(true)
    }

    pub(super) async fn comment_threads(
        &self,
        board_id: &BoardId,
    ) -> Result<Vec<CommentThreadSummary>> {
        let g = self.inner.lock().unwrap();
        let mut rows: Vec<&FakeCommentThread> = g
            .comment_threads
            .iter()
            .filter(|row| &row.board_id == board_id)
            .collect();
        rows.sort_by_key(|row| std::cmp::Reverse(row.last_seq));
        Ok(rows
            .into_iter()
            .map(|row| {
                let thread = &row.thread;
                let last = thread.comments.last().expect("a thread has a comment");
                CommentThreadSummary {
                    id: thread.id.clone(),
                    target: thread.target.clone(),
                    started_at: thread.started_at.clone(),
                    comments: thread.comments.len() as u32,
                    last_author: last.author,
                    last_written_at: last.written_at.clone(),
                }
            })
            .collect())
    }

    pub(super) async fn comment_thread(
        &self,
        board_id: &BoardId,
        thread_id: &CommentThreadId,
    ) -> Result<Option<CommentThreadRead>> {
        let g = self.inner.lock().unwrap();
        Ok(g.comment_threads
            .iter()
            .find(|row| &row.board_id == board_id && &row.thread.id == thread_id)
            .map(|row| row.thread.clone()))
    }
}
