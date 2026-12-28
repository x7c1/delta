//! A piece of disk state removing a session removed, as
//! `DELETE /api/sessions/{id}` reports it.

use serde::Serialize;
use ts_rs::TS;

use super::WireDiskItemKind;

/// A piece of disk state removing a session removed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, TS)]
#[ts(rename = "RemovedItem")]
pub struct WireRemovedItem {
    pub kind: WireDiskItemKind,
    /// The worktree's or clone's path, the branch's name, or the trusted
    /// directory.
    pub target: String,
}
