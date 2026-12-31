---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1231-1531-show-the-quoted-text-at-the-top-of-a-thread
created_at: 2026-12-31T06:31:31Z
updated_at: 2026-12-31T07:01:17Z
---

# feat(transcript): show the quoted text at the top of a thread branched from a selection

## Overview

A person can select text in an earlier message and branch from it: the
composer shows "Branch from selected text" with the quote, and the send
(`POST /api/sends` with `locator_quote` and `semantic_parent_uuid`) creates a
child thread whose first prompt the agent receives with the quote attached
(see `docs/guides/api/sends.md`). Once the send is made, the quote disappears
from the screen: the child thread shows only the person's prompt and the
answer, so nothing on screen tells the person which passage the thread is
about, or that the whole quote reached the agent. Before the send, the quote
above the composer is cut to two lines (`line-clamp-2` in
`frontend/packages/apps/web/src/features/composer/Composer.tsx`), so a long
quote cannot be read in full there either.

Make the quote visible in both places:

- **In the thread.** Put the quote above the first message of a child thread
  that was branched from a selection. It scrolls with the conversation (it is
  not pinned to the top of the pane). A quote longer than a few lines is shown
  folded, with the total number of lines, and can be unfolded to read it all.
  From the quote the person can go to the message it was taken from (the
  thread's root message in the parent thread), as the transcript's other
  jumps do.
- **Where the quote comes from.** The quote is already stored with the send
  (`send.locator_quote` in `backend/crates/gateway/delta-sqlite/`). Add it to
  the `Thread` shape the API returns (`docs/guides/api/shapes.md`, wire type
  in `delta-wire`, generated TypeScript via `make gen`), taken from the send
  that opened the thread, so that threads branched before this change show
  their quote too. A thread without such a record (the main thread, a branch
  made without a selection, or one whose send record is gone) has no quote,
  and nothing is shown for it. No migration is needed unless the lookup
  requires one; if one is, follow `docs/guides/compatibility.md`.
- **Before the send.** The quote above the composer can be read in full: long
  quotes are folded the same way, with the line count, and can be unfolded.
- Keep the quote that is sent to the agent, and how threads are named,
  exactly as they are: this change is about what the screen shows.
- Update `docs/guides/api/shapes.md` (the new `Thread` field and when it is
  absent) and the user-facing description of branching from a selection,
  wherever the guides describe it.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A store or server test shows a child thread branched with a
      `locator_quote` carrying that quote in the thread listing
      (`GET /api/sessions/{id}/threads` and the session list), and the main
      thread and a branch without a quote carrying none
- [x] A test shows a thread created before this change (its send record
      written without the new field being read) still answers its quote
- [x] A frontend test shows the quote rendered above the first message of a
      branched thread, scrolling with the messages, and nothing rendered for a
      thread without a quote
- [x] A frontend test shows a long quote folded with its total line count,
      unfolding to the full text, in the thread and above the composer
- [x] A frontend test shows that activating the quote's link moves to the
      thread's root message in the parent thread
- [x] A test pins that the `locator_quote` sent to the agent is unchanged by
      this change (the existing send tests keep their assertions)
- [x] `docs/guides/api/shapes.md` documents the new `Thread` field
