//! Comment threads on a board: a conversation between a person and the agent
//! about one node, edge, lane or group of a board.
//!
//! A thread belongs to a board by the board's own id and names its target by
//! its kind and id. It is kept apart from the board file and is not
//! deleted when its target leaves the board, since the same board can differ
//! between worktrees and branches; a thread whose target is not on the board
//! as read now is not shown.

mod comment_author;
pub use comment_author::CommentAuthor;

mod comment_body;
pub use comment_body::{CommentBody, CommentBodyError, MAX_COMMENT_BODY_CHARS};

mod comment_target;
pub use comment_target::{CommentTarget, CommentTargetMention};

mod comment_thread_id;
pub use comment_thread_id::CommentThreadId;
