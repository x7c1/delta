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
branch: task/1219-0005-undo-a-persons-board-edits
created_at: 2026-12-18T15:50:00Z
updated_at: 2026-12-18T19:00:18Z
---

# feat(board): undo and redo a person's board edits

## Overview

A person edits a board's nodes and edges right on the drawing in the board
pane (`frontend/packages/apps/web/src/features/board/`), and a removal
happens without a confirmation. A slip (removing the wrong node, a wrong
rename) has no way back except doing it again by hand, and a removed node
loses its note and edges.

This task adds undo and redo of the person's own edits in the pane.

## Specification

- Ctrl/Cmd+Z undoes the person's last edit on the shown board; Ctrl/Cmd+Shift+Z
  and Ctrl+Y redo it. The keys act only while the board pane has focus, as
  the other board keys do.
- History is a list of the person's confirmed edits on that board, each kept
  as the batch that was applied and the batch that reverses it, computed from
  the board before the edit (a removed node comes back with its id, label,
  note and every edge it took, with their ends and labels; a rename goes back
  to the old label; an added node or edge is removed). Undo posts the reverse
  batch through the same change endpoint, redo the forward one. A new edit
  clears the redo list.
- Node ids can be given in an `add-node`, but edge ids are always minted by
  Delta, so an edge that comes back (an undone edge removal, a redone edge
  addition) gets a new id. Read the new id from the answer's `applied` list
  and rewrite every history entry that names the old id, so later undo and
  redo steps still find that edge.
- An undone removal brings things back under their old ids, so the layout
  puts them back where they were (the layout seed already remembers ids it
  has placed; keep it remembering positions of removed nodes for this).
- The agent's changes are never undone. Undo applies the reverse batch to the
  board as it is now: when the agent changed the board in between in a way
  that makes the reverse batch refused (it removed the node being renamed
  back, it added a node with the same id), the server refuses it; then show a
  short message, drop that entry, and keep the rest of the history.
- History is per board and lives with the pane: switching boards keeps each
  board's history while the page is open; a reload starts empty. Undo and
  redo while a previous post is still in flight wait for it.
- Docs: `docs/guides/boards.md` — undo and redo.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Unit tests: the reverse batch of each kind of edit (add node, add node
      after, add edge, rename, note set and cleared, edge label set and
      cleared, remove edge, remove node with its edges and note) restores the
      board as it was (node ids included; edges by their ends and labels),
      when applied to the board after the edit
- [x] Unit tests: after an undo or redo mints a new edge id, the history
      entries naming the old id are rewritten to the new one
- [x] Pane tests: Ctrl+Z posts the reverse batch of the last edit and
      Ctrl+Shift+Z and Ctrl+Y post the forward batch again; a new edit clears
      redo
- [x] Pane tests: a refused undo shows a message and drops only that entry
- [x] Pane tests: Ctrl+Z typed in an input outside the pane posts nothing;
      the agent's changes are not in the history
