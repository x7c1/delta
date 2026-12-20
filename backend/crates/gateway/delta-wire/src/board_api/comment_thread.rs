//! One comment thread on a board with all its comments.

use delta_model::CommentTargetMention;
use delta_usecase::CommentThreadRead;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::{WireComment, WireCommentTarget};

/// Response for `POST /board/board/threads`, `GET /board/board/threads/{id}`
/// and `POST /board/board/threads/{id}/comments`, and for the browser's
/// same routes under `/api/sessions/{id}/board/threads`: the thread with all
/// its comments, oldest first. `awaiting_reply` is `true` when its newest
/// comment is a person's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(rename = "CommentThread")]
pub struct WireCommentThread {
    pub id: String,
    pub target: WireCommentTarget,
    /// When it was started, ISO-8601 UTC.
    pub started_at: String,
    pub awaiting_reply: bool,
    pub comments: Vec<WireComment>,
}

impl WireCommentThread {
    /// `thread`, its target named as `target` (the board's node or edge now).
    pub fn of(thread: &CommentThreadRead, target: &CommentTargetMention) -> Self {
        WireCommentThread {
            id: thread.id.as_str().to_owned(),
            target: target.into(),
            started_at: thread.started_at.clone(),
            awaiting_reply: thread.awaits_reply(),
            comments: thread.comments.iter().map(WireComment::from).collect(),
        }
    }
}
