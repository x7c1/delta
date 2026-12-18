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
branch: task/1219-0003-edit-a-boards-nodes-in-the-pane
created_at: 2026-12-18T15:30:00Z
updated_at: 2026-12-18T17:13:00Z
---

# feat(board): edit a board's nodes in the pane

## Overview

The board pane (`frontend/packages/apps/web/src/features/board/`) only shows
a board; a person has to ask the agent for every change. The browser can now
change a board (`POST /api/sessions/{id}/board/ops`, with a mutation in the
API client), and each `board_changed` event says whether an `agent` or a
`person` made the change.

This task lets a person select, add, rename, annotate and remove nodes right
on the drawing. Edges come in a following change. The board column sits
between the conversation and the terminal and is narrow, so there is no side
panel: everything happens on the drawing itself.

## Specification

Selecting:

- Clicking a node selects it (an outline set off from the node, distinct from
  the agent's change mark). Clicking empty space or pressing Escape clears
  the selection. Empty space includes the area inside the drawing: the
  invisible bounds node must let the pointer through (React Flow sets
  `pointer-events: all` inline on nodes once a node click handler exists, so
  this needs `!important` or an equivalent).
- A small toolbar appears just above the selected node (below it when there
  is no room above, never outside the pane) with `Add after`, `Rename`,
  `Note` and `Remove`. It hides while nodes glide after a change and while an
  input is open.
- A node the pane cuts off is brought into view when selected or edited; one
  already in view at a readable zoom is left where it is.

Adding:

- `Add after` adds a node connected by a new edge from the selected node (one
  batch: `add-node` with a client-chosen id, then `add-edge`), lays out, and
  opens a name input on the new node. Enter confirms; Escape, or confirming
  an empty name, drops it. Until confirmed it is shown provisionally and not
  written: the batch is posted on confirm.
- An `Add node` button in the pane header, and double-clicking empty space,
  add an unconnected node the same way.

Renaming and notes:

- `Rename`, double-clicking a node, or Enter on a selected node turns the
  label into an input in place: it sits where the label was, inside the node,
  in the label's type, and a longer name scrolls inside it; the node keeps
  its laid-out size while editing. Enter confirms, Escape cancels; an
  unchanged or empty name changes nothing.
- `Note` opens a multi-line input for the note under the node: Ctrl/Cmd+Enter
  or leaving the field confirms, Escape cancels, an empty note clears it.
- An IME composition's Enter does not confirm.

Removing:

- `Remove`, or Delete/Backspace on a selected node, removes it (and its
  edges) with no confirmation. The pane already shows a removal in place for
  a moment before the board closes up.

Writing and marks:

- Each confirmed edit posts one batch through the API client's mutation. On
  a refusal (for example the agent removed the node meanwhile), show a short
  message in the pane and keep the board as the server has it.
- A version caused by this pane's own change is not marked in the accent
  colour; an agent's change still is. Use the event's `author` and the
  revision the mutation answered.

Keys:

- Delete, Backspace, Enter and Escape act only while focus is inside the
  board pane, never while focus is in the conversation, the terminal or any
  other input. Clicking the drawing puts focus on the pane (React Flow nodes
  and edges themselves need not take focus), and the pane shows that it has
  focus.

Docs: `docs/guides/boards.md` — "Reading the board" no longer says the pane
only shows the board; describe editing nodes.

Out of scope: edges (connecting, selecting, labelling, removing), undo.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Pane tests: clicking a node selects it and shows the toolbar; clicking
      empty space inside the drawing and Escape clear it
- [x] Pane tests: `Add after` opens a name input on a provisional node;
      Enter posts one batch adding the node and the edge from the selected
      node; Escape and an empty name post nothing and remove the provisional
      node
- [x] Pane tests: `Add node` and a double-click on empty space add an
      unconnected node the same way
- [x] Pane tests: rename by double-click and by Enter posts a `set-node` with
      the new label; Escape and an unchanged name post nothing; the rename
      input lies within the node's box
- [x] Pane tests: the note input confirms with Ctrl+Enter, clears with an
      empty note, cancels with Escape
- [x] Pane tests: Delete on a selected node posts a `remove-node`; Delete
      and Backspace typed in an input outside the pane post nothing
- [x] Pane tests: a version answered for the pane's own change is not marked;
      an agent's change is; a refused batch shows a message
