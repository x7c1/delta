//! Recorded board changes and the sessions' cursors over them.

use delta_model::{BoardId, OpDescription, SessionId};

use crate::error::Result;
use crate::ports::{
    BoardChangeAuthor, BoardChangesRead, RecordedBoardChange, FIRST_READ_BOARD_CHANGES,
    KEPT_BOARD_CHANGES,
};

use super::{FakeStore, FAKE_CREATED_AT};

/// One recorded operation, mirroring a row of the SQL `board_change` table.
pub(crate) struct FakeBoardChange {
    pub(crate) seq: i64,
    pub(crate) board_id: BoardId,
    pub(crate) change: RecordedBoardChange,
}

impl FakeStore {
    pub(super) async fn record_board_changes(
        &self,
        board_id: &BoardId,
        session_id: &SessionId,
        author: BoardChangeAuthor,
        ops: &[OpDescription],
    ) -> Result<()> {
        let mut g = self.inner.lock().unwrap();
        for op in ops {
            g.next_board_change_seq += 1;
            let seq = g.next_board_change_seq;
            g.board_changes.push(FakeBoardChange {
                seq,
                board_id: board_id.clone(),
                change: RecordedBoardChange {
                    recorded_at: FAKE_CREATED_AT.to_owned(),
                    session_id: session_id.clone(),
                    author,
                    op: op.clone(),
                },
            });
        }
        let kept = g
            .board_changes
            .iter()
            .filter(|row| &row.board_id == board_id)
            .count();
        let mut excess = kept.saturating_sub(KEPT_BOARD_CHANGES);
        g.board_changes.retain(|row| {
            if excess > 0 && &row.board_id == board_id {
                excess -= 1;
                return false;
            }
            true
        });
        Ok(())
    }

    pub(super) async fn read_board_changes(
        &self,
        session_id: &SessionId,
        board_id: &BoardId,
        include_agent: bool,
    ) -> Result<BoardChangesRead> {
        let mut g = self.inner.lock().unwrap();
        let key = (session_id.clone(), board_id.clone());
        let cursor = g.board_change_cursors.get(&key).copied();
        let mut changes: Vec<RecordedBoardChange> = g
            .board_changes
            .iter()
            .filter(|row| &row.board_id == board_id && row.seq > cursor.unwrap_or(0))
            .filter(|row| include_agent || row.change.author == BoardChangeAuthor::Person)
            .map(|row| row.change.clone())
            .collect();
        let truncated = cursor.is_none() && changes.len() > FIRST_READ_BOARD_CHANGES;
        if truncated {
            changes.drain(..changes.len() - FIRST_READ_BOARD_CHANGES);
        }
        let newest = g
            .board_changes
            .iter()
            .filter(|row| &row.board_id == board_id)
            .map(|row| row.seq)
            .max();
        if let Some(newest) = newest {
            g.board_change_cursors.insert(key, newest);
        }
        Ok(BoardChangesRead { changes, truncated })
    }

    pub(super) async fn unread_board_changes(
        &self,
        session_id: &SessionId,
        board_id: &BoardId,
    ) -> Result<u64> {
        let g = self.inner.lock().unwrap();
        let cursor = g
            .board_change_cursors
            .get(&(session_id.clone(), board_id.clone()))
            .copied()
            .unwrap_or(0);
        let unread = g
            .board_changes
            .iter()
            .filter(|row| &row.board_id == board_id && row.seq > cursor)
            .filter(|row| row.change.author == BoardChangeAuthor::Person)
            .take(FIRST_READ_BOARD_CHANGES + 1)
            .count();
        Ok(unread as u64)
    }
}
