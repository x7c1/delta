---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1229-2136-fix-double-sends-and-question-card-scrolling
created_at: 2026-12-29T21:36:00Z
updated_at: 2026-12-29T22:49:29Z
---

# fix: stop a double send at the end of a compaction, and show an arriving question card without losing the reader's place

## Overview

Three gaps are left in the conversation pane. Fix all three in this change.

1. **A message sent just before a compaction ends can still arrive twice.**
   While Claude Code compacts, it queues a message the person sends and
   records it in the transcript; Delta reads that record so it does not type
   the message again (`look_for_queued_send` in
   `backend/crates/domain/delta-usecase/src/interactor/enqueue/redispatch_stuck.rs`).
   Claude Code takes about 0.4 seconds to write the record. When the hook that
   ends the compaction arrives before the record is written, Delta finds no
   record and types the message again, so it arrives twice. Before deciding
   to type it again, wait briefly for the record (long enough to cover that
   delay with a margin, with the wait's length named in one place) and decide
   only after that. A test with a fake clock covers a record that appears
   within the wait (no second send) and one that never appears (the message is
   sent again).
2. **An arriving question card scrolls away from text the person is
   selecting.** When a question card arrives while the person has text
   selected in an older message, the pane reveals its tail
   (`revealTail`, `frontend/packages/apps/web/src/features/transcript/useStickToBottom.ts`
   and `TranscriptTailCards.tsx`), and the selection scrolls out of view. The
   selection itself survives. While a non-empty selection lies inside the
   transcript, do not scroll to the tail when a card arrives; the card is
   still announced wherever cards are announced today, and the scroll happens
   once the selection is cleared or the person scrolls down.
3. **Two cards taller than the pane hide the top of the one that arrived.**
   `revealTail` aligns the bottom of the transcript, so when the cards
   together are taller than the pane, the top of the card that just arrived
   can be above the visible area. Bring the arriving card itself into view
   (for example `scrollIntoView({ block: 'nearest' })` on it) so its top,
   where its question is, is visible.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A usecase test with a fake clock shows a queued send whose transcript
      record appears within the wait is not typed again, and one whose record
      never appears is typed again once the wait ends
- [x] A web test shows that a question card arriving while text in an older
      message is selected does not scroll the transcript, and that the tail is
      revealed once the selection is cleared
- [x] A web test shows that when the cards are taller than the pane, the card
      that arrived is the one brought into view (its top is visible)
