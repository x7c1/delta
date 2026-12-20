---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check && ! grep -rq "key === .z." frontend/packages/apps/web/src/features/board/'
assignee: null
branch: task/1220-1520-keep-the-comment-drawers-keys-from-undoing-the-board
created_at: 2026-12-20T06:20:58Z
updated_at: 2026-12-20T07:01:23Z
---

# fix(board): keep the comment drawer's keys from undoing the board, and read Z and Y as the text fields do

## Overview

The board pane undoes and redoes the person's board edits on Ctrl+Z
(Cmd+Z), Ctrl+Shift+Z (Cmd+Shift+Z) and Ctrl+Y, read by `historyKey` in
`frontend/packages/apps/web/src/features/board/BoardPane.tsx` from the
pane's `onKeyDown`. Two things are wrong with it.

1. The comment drawer (`BoardCommentDrawer`) sits inside the pane's element,
   so a key pressed with the focus on one of the drawer's buttons (or any of
   its elements that is not a text field) bubbles to the pane, and Ctrl+Z
   there undoes the last board edit — an edit the person is not looking at
   while they read or write a comment. `historyKey` only skips text fields
   (`isTextField`). Keys pressed anywhere inside the drawer must not reach
   the board's undo and redo. Escape in the drawer must still close it and
   give the drawing back the focus, as now.
2. `historyKey` decides the letter by `event.key` alone. Under a layout
   without a Latin Z or Y (Russian, Greek, Hebrew, ...) `event.key` is a
   non-Latin letter, so the board's undo and redo do not work at all, while
   the text fields' Ctrl+Z handled by
   `frontend/packages/apps/web/src/undoKeys.ts` does (`isZKey`: an ASCII
   `event.key` decides, otherwise the physical key `event.code`). Share that
   rule: export it from `undoKeys.ts` (generalised to a letter if that is
   the clean way to cover Y too, e.g. `isLetterKey(event, 'z')`) and use it
   in `historyKey` for both Z and Y, so the two never disagree.

Guard: the keys the board already answers keep working as now — Ctrl+Z /
Cmd+Z undo, Ctrl+Shift+Z / Cmd+Shift+Z and Ctrl+Y redo, a key typed in a
text field stays the field's own, and Alt with any of them does nothing.
The text fields' undo in `undoKeys.ts` behaves as before.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A component test presses Ctrl+Z with the focus on a button of the
  open comment drawer after a board edit, and the edit is not undone; the
  same key on the drawing still undoes it
- [x] Escape pressed in the comment drawer still closes it (the existing
  comment tests pass unchanged)
- [x] A component test presses Ctrl+Z and Ctrl+Y under a non-Latin layout
  (`event.key` a Cyrillic letter, `event.code` `KeyZ` / `KeyY`) on the
  drawing, and the board edit is undone and redone
- [x] `historyKey` and `undoKeys.ts` share one letter test: the Z test in
  `BoardPane.tsx` no longer compares `event.key` to `'z'` itself
  (the grep appended to `check_command`)
- [x] `make check` passes
