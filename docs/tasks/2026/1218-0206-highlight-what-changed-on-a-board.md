---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint'
assignee: null
branch: task/1218-0206-highlight-what-changed-on-a-board
created_at: 2026-12-18T02:06:20Z
updated_at: 2026-12-18T02:33:48Z
---

# feat(board): highlight what changed on a board for a few seconds

## Overview

The board pane (`frontend/packages/apps/web/src/features/board/`) shows a
change to the board as soon as it arrives: the agent adds, renames or removes
nodes and edges with `delta-board`, the server sends `board_changed`, and the
pane lays the board out again. Tried by hand, the change appears in an instant
and nothing marks it, so the reader cannot tell what the agent changed.

This task marks the nodes and edges that changed for a few seconds after the
pane shows a new version of a board.

## Specification

- Compare the board the pane showed last with the one it now shows, by node
  and edge id (ids are stable; see `delta-model`'s board model):
  - added — an id that was not there;
  - changed — the same id with a different label or note (nodes) or label,
    `from` or `to` (edges).
- Mark added and changed nodes and edges for about three seconds, then let the
  mark fade. A node gets an accent outline or background; an edge gets an
  accent stroke and its label the same accent. Use delta's theme tokens so the
  mark reads in the light, dark and sepia themes.
- Removed nodes and edges are simply gone; no ghost is drawn.
- The first time a board is shown in the page (including after a reload or
  after choosing another board in the picker) marks nothing: there is no
  previous version the reader saw.
- The mark does not depend on who changed the board: a change read by the
  periodic revalidation (an editor, a `git switch`) is marked the same way as
  one announced by `board_changed`.
- Start the mark once the nodes have reached their new places (after the
  existing move transition in `BoardView.tsx`), so it marks where the node
  is, not where it was.
- A second change during the mark restarts the timer for what that change
  touched and leaves the others to finish.
- With `prefers-reduced-motion`, show the mark without the fade (on, then
  off).
- Keep the diff a pure function beside the layout code, tested on its own.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Unit tests of the diff: added and changed nodes and edges are found by
      id; an unchanged board, and the first board shown, mark nothing; a
      removed id is not reported as marked
- [x] Pane tests: after a board update, the added and changed nodes and edges
      carry the mark and the others do not; the mark is gone after its
      duration (fake timers)
