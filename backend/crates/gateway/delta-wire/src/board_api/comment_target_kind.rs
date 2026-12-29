//! Which kind of thing a comment thread is about.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Which kind of thing a comment thread is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename = "CommentTargetKind")]
pub enum WireCommentTargetKind {
    Node,
    Edge,
    Lane,
    Group,
}
