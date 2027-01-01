---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, user-experience, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! git grep -q "that earlier discussion" -- backend'
assignee: null
branch: task/0101-1726-fold-long-quotes-by-height-and-test-streaming-tables
created_at: 2027-01-01T08:26:54Z
updated_at: 2027-01-01T08:47:23Z
---

# fix(transcript): fold long single-line quotes by height and pin streaming tables with a test

## Overview

Three small fixes in how a conversation's quotes and live replies are shown,
and in one sentence Delta sends to the agent.

1. **A long quote with no line breaks is never folded at the top of a
   thread.** `FoldableQuote`
   (`frontend/packages/apps/web/src/features/transcript/FoldableQuote.tsx`)
   counts the lines split at `\n` (`quoteLines`). A long paragraph with no
   line break is one "line" and is always shown whole. Fold by the rendered
   height instead: fold once the quote is taller than three lines of text.
   "Show all N lines" no longer matches what is on screen when lines wrap,
   so change the wording, for example to "Show all" / "Show less". Check that
   folding follows the pane's width when it changes (a quote that fits after
   widening unfolds; one that no longer fits folds). Check it for both places
   the component is used: the quote at the top of a thread (`ThreadQuote.tsx`)
   and the quote above the composer before sending (`Composer.tsx`). jsdom has
   no layout, so the tests may stub element heights (or a `ResizeObserver`) to
   drive the measurement.
2. **No test checks that the live reply passes `streaming` to
   `AssistantMarkdown`.** `TranscriptPane.tsx` passes
   `streaming={!streaming.done}`. If that is lost, a table's first column
   flickers while a reply streams. Add a test that fails when the prop is
   dropped or inverted.
3. **The text Delta gives the agent when the user switches threads calls the
   conversation thread "that earlier discussion".** "Discussion" is now the
   name of a board's comment thread. Change the sentence in
   `backend/crates/domain/delta-usecase/src/interactor/context/frame_thread_switch_context.rs`
   to "that earlier thread", and update the comments and tests in
   `thread_switch_context.rs` (and anywhere else that quotes the sentence) to
   match.

States to cover with tests for item 1: a short quote (not folded, no toggle),
a quote with many short lines (folded), a single long line taller than three
lines (folded), toggling open and closed, and a width change that crosses the
threshold in each direction.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `FoldableQuote` folds by rendered height. Tests cover a single long line
      taller than three lines, a quote with many short lines, a short quote
      (no toggle), toggling, and a width change in both directions.
- [x] The toggle's wording does not claim a line count that differs from what is
      shown; tests for the thread quote and for the composer's quote assert it.
- [x] A `TranscriptPane` test fails if the live reply stops passing
      `streaming` to `AssistantMarkdown` (or passes it inverted).
- [x] The thread-switch text says "that earlier thread", and no backend source
      says "that earlier discussion" (grep gate appended to `check_command`).
