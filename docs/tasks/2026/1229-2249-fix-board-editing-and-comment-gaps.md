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
branch: task/1229-2249-fix-board-editing-and-comment-gaps
created_at: 2026-12-29T22:49:00Z
updated_at: 2026-12-29T23:37:50Z
---

# fix(board): close the gaps in board editing and comments

## Overview

Six gaps are left in the board pane's editing and comments. Fix all six in
this change. Paths are under `frontend/packages/apps/web/src/features/board/`
unless they say otherwise.

1. **Undo can silently undo the wrong edit.** `edit` in `useBoardWriter.ts`
   records the inverse of each edit for undo. When it cannot build the inverse
   (for example, deleting a node that has an agent's edge the pane has not yet
   read), it only reports a warning and keeps no history entry, so the next
   undo quietly reverts the edit before. When the inverse cannot be built,
   clear the undo (and redo) history, so undo can never skip an edit. Keep the
   warning report.
2. **A half-written comment is lost when its target disappears.** When the
   node, edge, lane or group a comment is about is removed from the board,
   `useBoardComments.ts` closes the comment drawer and the text being typed
   is gone. Keep the drawer, or at least the draft text, while the person has
   typed something: show that the target no longer exists, keep the text
   visible so it can be copied, and do not offer to send it. A drawer with no
   draft still closes as today.
3. **Undoing a group's removal puts it last among its siblings.** The group's
   contents and nesting come back, but its place among sibling groups (the
   order the place-in menu shows) can change, because `add-group` has no
   position, unlike a lane's `before`. Give `add-group` an optional position
   (the sibling it goes before), apply it in the board model
   (`backend/crates/domain/delta-model/src/board/board_op.rs` and
   `apply/group.rs`), accept it in the CLI's operation format, and have the
   pane's inverse of a group removal pass the original position. Keep boards
   and operations written without it working as now (it goes last).
4. **A board that can no longer be drawn takes down the whole board region
   once.** `holds` in `useBoardEditor.ts` reads the board's content outside
   the drawing's error boundary. When the server's answer has an unexpected
   shape while something is selected, the crash escapes to the board region
   and the person has to press "Try again" to get the tab back. Keep that read
   inside the drawing's frame (or guard it), so a board that cannot be drawn
   shows the drawing's own notice while the tabs stay usable.
5. **A lane being renamed still shows its selection frame.** While a lane's
   name is edited, the selection or highlight frame of the lane band stays
   drawn next to the input's frame. Hide the band's selection/highlight frame
   while its name is being edited, as the name's frame was hidden before.
6. **The user guide does not say the hidden toolbar is reachable by
   keyboard.** `docs/guides/boards.md` does not mention that the toolbar of the
   selected item, hidden while idle, is still reached with the keyboard (Tab)
   and shows on focus (`board.css`, `:focus-visible`). Add that to the guide.

After changing `delta-wire` or board operation types, run `make gen` and commit
the regenerated bindings. Keep the mock API in step with the server for the
new `add-group` position.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A web test shows that after an edit whose inverse cannot be built, undo
      does nothing (history cleared) rather than reverting an earlier edit
- [x] A web test shows that removing the target of a comment with a draft
      keeps the draft text visible, says the target is gone, and offers no
      send; and that a drawer without a draft still closes
- [x] Model tests show `add-group` with a position inserts before that
      sibling, without one appends, and an unknown position is refused; a web
      test shows undoing a group's removal restores its place among siblings
- [x] A web test shows a board answer of an unexpected shape with an item
      selected leaves the board tabs usable and shows the drawing's notice
- [x] A web test shows a lane's band frame is not drawn while its name is
      being edited
- [x] The generated wire bindings are up to date (`make gen-check`, part of
      `make check`)

### Before merge (verified outside the check command)

- [x] Reading the diff of `docs/guides/boards.md` confirms it tells the reader
      that the selected item's toolbar, hidden while idle, is reached with the
      keyboard and shows on focus
