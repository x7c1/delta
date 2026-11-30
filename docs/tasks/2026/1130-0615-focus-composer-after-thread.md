---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check && ! grep -rq 'data-message-body=' frontend/packages/apps/web/src/features/transcript/"
assignee: null
branch: task/1130-0615-focus-composer-after-thread
created_at: 2026-11-30T06:02:06Z
updated_at: 2026-11-30T06:48:30Z
---

# feat(web): focus the composer after threading selected text

## Overview

Text selected in a transcript message shows a small toolbar with two actions,
**Quote** and **Thread**
(`frontend/packages/apps/web/src/features/transcript/TranscriptSelectionToolbar.tsx`).
Quote adds the selection to the composer's draft and then focuses the
composer's textarea, with the caret after the quote, so the user can type
right away. Thread arms a pending branch from the selection
(`onThread`, handled by `handleThreadFromSelection` in
`TranscriptPane.tsx`, which calls `setBranchOrigin`), but leaves focus where
it was: the toolbar prevents the default of its buttons' `mousedown`, so focus
does not move to the composer, and the user has to click the composer before
typing the message for the new branch.

Make Thread focus the composer's textarea as well, after the pending branch is
armed, so the message for the branch can be typed at once. This applies to both
ways of taking the action: the toolbar's Thread button and the `B` shortcut
(when the "Selection shortcuts" setting is on). Thread does not change the
draft, so the caret is left where the user last left it in the textarea; where
the textarea never held the caret, put it at the end of the draft (the same
reading Quote uses for "wherever the user left off"). If arming the branch
re-renders or re-mounts the composer, make sure focus lands on the textarea that
is shown after the branch is armed (for example by flushing the store update
synchronously, as Quote does with `flushSync`, or by focusing after the
render).

The composer's textarea is reached the way Quote reaches it, through
`useOptionalComposerDraftTarget()`. Where there is no draft target, Thread
still arms the branch and simply does not move focus.

Update the toolbar's doc comment so the Thread bullet describes the new
behaviour.

In the same change, fix the duplicated attribute name: `MessageItem.tsx`
writes `data-message-body="true"` as a literal string instead of using the
`MESSAGE_BODY_ATTRIBUTE` constant exported by
`TranscriptSelectionToolbar.tsx`, so changing one without the other would make
the toolbar unable to find message bodies. Make `MessageItem` derive the
attribute from the constant (for example via a spread
`{...{ [MESSAGE_BODY_ATTRIBUTE]: 'true' }}`), and adjust the comment there.
If importing the constant from the toolbar into `MessageItem` would create an
import cycle, move the constant to a small module both import from.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test asserts that pressing the toolbar's Thread button arms the pending
      branch (the composer store's `branchOrigin` is set from the selection)
      and leaves the composer's textarea as `document.activeElement`
- [x] A test asserts the same for the `B` shortcut with the "Selection
      shortcuts" setting on
- [x] A test asserts that Thread on a composer whose textarea never held the
      caret puts the caret at the end of the draft, and that Thread does not
      change the draft's text
- [x] The existing Quote tests still pass unchanged in what they assert (Quote
      still inserts the quote and focuses the textarea with the caret after it)
- [x] `MessageItem.tsx` no longer contains the literal `data-message-body`
      attribute string; it uses `MESSAGE_BODY_ATTRIBUTE` (gate:
      `! grep -rq 'data-message-body=' frontend/packages/apps/web/src/features/transcript/`)
