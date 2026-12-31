//! One comment thread on a board with all its comments.

use delta_model::CommentTargetMention;
use delta_usecase::CommentThreadRead;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireComment, WireCommentTarget};

/// Response for `POST /board/board/threads`, `GET /board/board/threads/{id}`
/// and `POST /board/board/threads/{id}/comments`, and for the browser's
/// same routes under `/api/sessions/{id}/board/threads`: the thread with all
/// its comments, oldest first. `awaiting_reply` is `true` when it is not
/// resolved and its newest comment is a person's; `resolved` is `true` while
/// the person has it resolved.
///
/// `earlier_comments` is answered to the agent's `GET` only: how many older
/// comments `comments` leaves out, absent when it holds them all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "CommentThread")]
pub struct WireCommentThread {
    pub id: String,
    pub target: WireCommentTarget,
    /// When it was started, ISO-8601 UTC.
    pub started_at: String,
    pub awaiting_reply: bool,
    pub resolved: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub earlier_comments: Option<u32>,
    pub comments: Vec<WireComment>,
}

impl WireCommentThread {
    /// `thread`, its target named as `target` (as the board has it now).
    pub fn of(thread: &CommentThreadRead, target: &CommentTargetMention) -> Self {
        WireCommentThread {
            id: thread.id.as_str().to_owned(),
            target: target.into(),
            started_at: thread.started_at.clone(),
            awaiting_reply: thread.awaits_reply(),
            resolved: thread.resolved,
            earlier_comments: None,
            comments: thread.comments.iter().map(WireComment::from).collect(),
        }
    }

    /// The thread without its `count` oldest comments, saying so.
    pub fn without_earlier(mut self, count: usize) -> Self {
        let count = count.min(self.comments.len());
        if count > 0 {
            self.comments.drain(..count);
            self.earlier_comments = Some(u32::try_from(count).unwrap_or(u32::MAX));
        }
        self
    }
}
