//! Transcript messages and the per-session transcript read cursor.

use delta_model::{Message, MessageUuid, SessionId, ThreadId};

use crate::error::{Error, Result};

use super::FakeStore;

impl FakeStore {
    pub(super) async fn last_activity_at(&self, session_id: &SessionId) -> Result<Option<String>> {
        let g = self.inner.lock().unwrap();
        Ok(g.messages
            .iter()
            .filter(|m| &m.session_id == session_id)
            .filter_map(|m| m.created_at.clone())
            .max())
    }

    pub(super) async fn upsert_messages(&self, messages: &[Message]) -> Result<()> {
        let mut g = self.inner.lock().unwrap();
        for m in messages {
            if let Some(existing) = g.messages.iter_mut().find(|e| e.uuid == m.uuid) {
                *existing = m.clone();
            } else {
                g.messages.push(m.clone());
            }
        }
        Ok(())
    }

    pub(super) async fn message_count(&self, session_id: &SessionId) -> Result<usize> {
        let g = self.inner.lock().unwrap();
        Ok(g.messages
            .iter()
            .filter(|m| &m.session_id == session_id)
            .count())
    }

    pub(super) async fn latest_message_uuid(
        &self,
        session_id: &SessionId,
    ) -> Result<Option<MessageUuid>> {
        let g = self.inner.lock().unwrap();
        Ok(g.messages
            .iter()
            .filter(|m| &m.session_id == session_id)
            .max_by_key(|m| m.seq)
            .map(|m| m.uuid.clone()))
    }

    pub(super) async fn transcript_lines_read(&self, session_id: &SessionId) -> Result<usize> {
        Ok(self
            .inner
            .lock()
            .unwrap()
            .transcript_lines_read
            .get(session_id)
            .copied()
            .unwrap_or(0))
    }

    pub(super) async fn set_transcript_lines_read(
        &self,
        session_id: &SessionId,
        lines: usize,
    ) -> Result<()> {
        let mut g = self.inner.lock().unwrap();
        if g.fail_set_transcript_lines_read {
            return Err(Error::store_message(format!(
                "injected line cursor write failure for {session_id}"
            )));
        }
        g.transcript_lines_read.insert(session_id.clone(), lines);
        Ok(())
    }

    pub(super) async fn thread_messages(&self, thread_id: ThreadId) -> Result<Vec<Message>> {
        let g = self.inner.lock().unwrap();
        let mut out: Vec<Message> = g
            .messages
            .iter()
            .filter(|m| m.thread_id == thread_id)
            .cloned()
            .collect();
        out.sort_by_key(|m| m.seq);
        Ok(out)
    }
}
