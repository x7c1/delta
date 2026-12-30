//! The auto-compact re-dispatch debounce — at most one re-dispatch per compact
//! event, whichever of the two driving paths fires first — and the wait before
//! that re-dispatch decides whether to type the awaited send again.

use std::time::{Duration, Instant};

use super::compact_redispatch::CompactRedispatch;
use super::SessionRuntime;

/// How long after an auto-compact re-dispatch fires for a session before
/// another re-dispatch may run for the same session.
///
/// Two paths drive auto-compact re-dispatch — the live
/// `SessionStart(source=compact)` hook and the ingestion-time
/// `Effect::AutoCompactFinished` from the same compaction summary line — and
/// on a live session both can land within a single tick. Without a debounce
/// each `Dispatched` send would be re-typed twice, producing a spurious
/// double submission. Set generously above the gap between the hook and the
/// ingest (the hook fires when Claude finishes compacting; the tail ingests
/// the summary line on the next poll) but well under any plausible interval
/// between distinct compactions.
pub const AUTO_COMPACT_REDISPATCH_DEBOUNCE: Duration = Duration::from_secs(2);

/// How long after a compaction finishes Delta waits for Claude Code's record
/// that it queued the awaited send, before deciding to type the send again.
///
/// A prompt typed while Claude Code compacts is queued, not swallowed, and
/// Claude Code records that in the transcript — but about 0.4 seconds after the
/// keystrokes. When the compaction ends inside that gap, its signal (the
/// `SessionStart(source=compact)` hook, or the summary line) arrives before the
/// record, and deciding at once would type a queued prompt a second time. The
/// wait covers the gap with a wide margin. The decision is taken on the first
/// background tick after the wait, so a prompt that really was swallowed is
/// typed again that much after the compaction's end.
pub const QUEUED_SEND_RECORD_WAIT: Duration = Duration::from_millis(1500);

impl SessionRuntime {
    /// Try to claim a window for an auto-compact re-dispatch as of `now`,
    /// returning `true` when the caller should proceed and `false` when a
    /// recent re-dispatch already covered the same compact event.
    ///
    /// On `true` the stamp is updated to `now`. The debounce window is
    /// [`AUTO_COMPACT_REDISPATCH_DEBOUNCE`]; see the field docstring on
    /// [`Self::last_auto_compact_redispatch_at`] for why both the hook path
    /// and the ingestion-effect path key on the same stamp.
    ///
    /// A re-dispatch already scheduled and still waiting (see
    /// [`Self::schedule_compact_redispatch`]) covers the event too.
    pub(in crate::interactor) fn try_claim_auto_compact_redispatch(
        &mut self,
        now: Instant,
    ) -> bool {
        if self.compact_redispatch.is_some() {
            return false;
        }
        let stale = self
            .last_auto_compact_redispatch_at
            .map(|t| now.duration_since(t) >= AUTO_COMPACT_REDISPATCH_DEBOUNCE)
            .unwrap_or(true);
        if stale {
            self.last_auto_compact_redispatch_at = Some(now);
        }
        stale
    }

    /// Schedule the decision whether to re-type `send_id` for
    /// [`QUEUED_SEND_RECORD_WAIT`] after `now`, replacing any earlier one.
    pub(in crate::interactor) fn schedule_compact_redispatch(
        &mut self,
        send_id: i64,
        now: Instant,
    ) {
        self.compact_redispatch = Some(CompactRedispatch {
            send_id,
            due: now + QUEUED_SEND_RECORD_WAIT,
        });
    }

    /// Whether a scheduled re-dispatch is still waiting to be decided.
    pub(in crate::interactor) fn compact_redispatch_pending(&self) -> bool {
        self.compact_redispatch.is_some()
    }

    /// Take the scheduled re-dispatch once it is due as of `now`, returning the
    /// send it was scheduled for; `None` while it still waits, or when none is
    /// scheduled.
    ///
    /// Taking it restarts the debounce from `now`, as a re-dispatch run there
    /// and then would have: the other path's signal for the same compaction may
    /// still arrive after the wait.
    pub(in crate::interactor) fn take_due_compact_redispatch(
        &mut self,
        now: Instant,
    ) -> Option<i64> {
        let scheduled = self.compact_redispatch.filter(|r| now >= r.due)?;
        self.compact_redispatch = None;
        self.last_auto_compact_redispatch_at = Some(now);
        Some(scheduled.send_id)
    }
}
