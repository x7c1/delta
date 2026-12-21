---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1221-0813-move-add-node-to-a-drawing-tool-column
created_at: 2026-12-21T08:13:14Z
updated_at: 2026-12-21T08:37:51Z
---

# feat(board): move Add node from the header to a tool column at the drawing's top left

## Overview

All paths below are under `frontend/packages/apps/web/src/features/board/`.

The board pane's header (`BoardPane.tsx`) carries a text button "Add node"
(title "Add a node (or double-click empty space)") next to the board tabs and
the close button. Adding a node is an editing tool on the drawing, and more
drawing tools are expected (for example a toggle for selecting several nodes by
a range), so it belongs on the drawing.

- Remove the "Add node" button from the header; the header holds the board
  tabs and the close button only.
- Float a vertical column of drawing tools at the top left of the drawing
  area, and put the add-node button in it as its only tool for now. Build it
  as a column meant to take more tools (a small component rendering a list of
  tool buttons), not a one-off button.
- Keep it apart from React Flow's zoom controls (`<Controls>` at the bottom
  left in `BoardView.tsx`): do not add the tool to `Controls`, so view controls
  and editing tools stay separate.
- The icon is a rounded square with a small `+` over it, drawn as inline SVG
  like the board's other icons (a plain `+` would be confused with zoom in).
  Its tooltip (`title`) and `aria-label` are "Add a node (or double-click empty
  space)". Clicking it does what the header button did.
- Match the size and border of the `Controls` buttons.
- Show the column only when the board can be edited (today's `editable` in
  `BoardPane.tsx`), including a board with no nodes; not when the board failed
  to load.
- The column must stay usable when the selected node's toolbar or a comment
  badge is near it: give it a stacking order above the drawing's nodes and
  edges, and make sure it does not swallow clicks meant for the drawing outside
  its own buttons.
- Update tests and `docs/guides/boards.md` where they refer to the header's
  "Add node" button.

Guard: adding a node by double-clicking empty space, and what the add does,
stay as they are.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test asserts the header has no "Add node" button and the drawing has a
  tool column containing a button named "Add a node (or double-click empty
  space)", and clicking it adds a node as the header button did.
- [x] A test asserts the column is shown for an editable board with no nodes
  and absent when the board failed to load.
- [x] A test asserts the add button is not inside React Flow's controls.
- [x] `make check` passes.
