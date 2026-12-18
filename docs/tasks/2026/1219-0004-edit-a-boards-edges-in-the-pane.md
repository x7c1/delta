---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-edit
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint'
assignee: null
branch: task/1219-0004-edit-a-boards-edges-in-the-pane
created_at: 2026-12-18T15:40:00Z
updated_at: 2026-12-18T18:30:25Z
---

# feat(board): edit a board's edges in the pane

## Overview

The board pane (`frontend/packages/apps/web/src/features/board/`) lets a
person select, add, rename, annotate and remove nodes on the drawing, posting
each edit through the browser's change endpoint. Edges cannot be edited yet:
a person cannot connect two existing nodes, label an arrow or remove one.

This task adds editing edges on the drawing, in the same style as nodes.

## Specification

Connecting:

- Each node shows a small handle on its edge (the bottom, where arrows
  leave). Dragging from it to another node adds an edge (`add-edge`). A drop
  on the same node, on empty space, or on a node that already has an edge in
  the same direction from this node adds nothing.
- While dragging, the line follows the pointer; the target node under the
  pointer is highlighted.

Selecting:

- Clicking an arrow, along a generous band around its route, or its label,
  selects the edge (drawn heavier in the accent colour, distinct from hover).
  Selecting an edge clears a node selection and the other way round. Empty
  space and Escape clear it.
- A toolbar with `Label` and `Remove` appears by the edge's label (by the
  middle of its route when it has none), above it, or below when there is no
  room, never outside the pane.

Labelling:

- `Label`, double-clicking the arrow or its label, or Enter on a selected
  edge opens an input exactly where the label is, at its size and in its
  type, growing with the text as it is typed (CSS `field-sizing: content`, or
  measure the text), centred on the same point; an edge with no label gets a
  small input at the middle of its route. Enter confirms, Escape cancels; an
  empty label clears it (`set-edge` with no label); an unchanged one posts
  nothing.

Removing:

- `Remove`, or Delete/Backspace on a selected edge, removes it
  (`remove-edge`) with no confirmation; the pane shows the removal in place
  for a moment as for nodes.

Keys, writing, refusals and marks behave as for nodes: keys only while the
pane has focus, one batch per confirmed edit, a refusal shows a message, the
pane's own change is not marked.

Docs: `docs/guides/boards.md` — editing edges.

Out of scope: undo.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Pane tests: a connection from one node's handle to another posts one
      `add-edge`; a self-connection and a duplicate same-direction edge post
      nothing
- [x] Pane tests: clicking an arrow or its label selects the edge and shows
      the toolbar; selecting a node clears it; empty space and Escape clear it
- [x] Pane tests: the label input sits at the label's place with the label's
      size; Enter posts a `set-edge` with the new label; an empty label posts
      a `set-edge` clearing it; Escape and an unchanged label post nothing
- [x] Pane tests: Delete on a selected edge posts a `remove-edge`; typed in
      an input outside the pane it posts nothing
