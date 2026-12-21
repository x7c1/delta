---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check && ! grep -q 'function writtenAt' frontend/packages/apps/web/src/features/board/CommentThreadView.tsx"
assignee: null
branch: task/1221-0645-show-comment-times-like-message-times
created_at: 2026-12-21T06:45:19Z
updated_at: 2026-12-21T06:59:50Z
---

# feat(board): show a comment's time the way the conversation pane shows a message's

## Overview

`frontend/packages/apps/web/src/features/board/CommentThreadView.tsx` formats
a comment's `written_at` with its own `writtenAt` helper
(`toLocaleString` with `dateStyle: 'short', timeStyle: 'short'`), so a board
comment reads like `12/21/26, 3:04 PM` while the messages in the conversation
pane read `2026-12-21 15:04:05`, in a monospace, tabular style. The two panes
sit side by side and the reader compares the times across them.

- Format the comment's time with `formatLocalDateTime(written_at, true)`
  (`src/utils/formatLocalDateTime.ts`), to the second, and render it through
  `MessageTimestamp` (`src/features/transcript/MessageTimestamp.tsx`), the one
  place that defines a timestamp's look. Remove the local `writtenAt` helper.
- Keep the `<time dateTime=…>` element (or an equivalent machine-readable
  attribute) so the stored ISO value stays available.
- Push the time to the right end of the "You" / "Agent" line, so the author is
  at the left and the time at the right.
- An absent or unparseable `written_at` renders no time, as today.

Guard: the comment's author label, its text, and the thread's ordering stay as
they are.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test renders a comment with a known `written_at` and asserts the shown
  time equals `formatLocalDateTime(written_at, true)` and carries the
  `MessageTimestamp` look.
- [x] A test asserts an unparseable `written_at` renders no time.
- [x] `writtenAt` no longer exists in `CommentThreadView.tsx`
  (a grep gate in `check_command`).
- [x] `make check` passes.
