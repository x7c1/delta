//! The re-type a finished compaction schedules for the awaited send.

use std::time::Instant;

/// A re-type of the awaited send that a finished compaction has scheduled for
/// `due`, once Claude Code has had time to record that it queued the send
/// instead (see [`QUEUED_SEND_RECORD_WAIT`]).
///
/// [`QUEUED_SEND_RECORD_WAIT`]: super::QUEUED_SEND_RECORD_WAIT
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct CompactRedispatch {
    /// The send the turn machine was awaiting when the compaction finished.
    pub(super) send_id: i64,
    /// When to decide whether to type it again.
    pub(super) due: Instant,
}
