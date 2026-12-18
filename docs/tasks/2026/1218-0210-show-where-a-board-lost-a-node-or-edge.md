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
branch: task/1218-0210-show-where-a-board-lost-a-node-or-edge
created_at: 2026-12-18T08:30:56Z
updated_at: 2026-12-18T08:52:45Z
---

# feat(board): show for a moment where a node or edge was removed

## Overview

The board pane (`frontend/packages/apps/web/src/features/board/`) marks the
nodes and edges a new version of a board added or changed for a few seconds
(`changes.ts`, `useChangeMarks.ts`, `BoardView.tsx`). A removed node or
edge is simply gone from the next layout, so the reader cannot tell where
something disappeared.

This task shows each removed node and edge for a moment where it was, then
takes it away.

## Specification

- Extend the diff in `changes.ts` to report removed node and edge ids (an id
  in the previous board that is not in the next). A node's removal takes the
  edges touching it with it; report those edges as removed too.
- When the pane shows a new version, keep drawing each removed node at its
  rectangle in the previous layout, and each removed edge along its previous
  route (with its label at its previous place), as a "ghost": a distinct
  removal look built from delta's theme tokens (for example the danger
  colour, faded or dashed) so it reads in the light, dark and sepia themes
  and is not confused with the added/changed accent.
- The ghost shows for about the same few seconds as the change mark, fading
  out, then is gone. With `prefers-reduced-motion` it shows without the fade
  (on, then off).
- The ghost is not part of the board: it is not hoverable as an edge, carries
  no `board-node` test id or role the live nodes have, is hidden from
  assistive technology, and does not count in the live layout (it neither
  moves other nodes nor feeds the next layout's seed or saved layout).
- Ghost positions come from the previous layout only. If the surviving nodes
  move (the layout changed around the removal), the ghost stays where the
  removed thing was; it is acceptable that it overlaps something briefly.
- The fit bounds (the invisible bounds node) are those of the live drawing;
  ghosts do not widen them.
- A further change during the ghost's time keeps the existing ghosts until
  their own timer ends and adds ghosts for what the new change removed.
- The first board shown, and switching boards in the picker, show no ghosts.
- Keep the removal diff pure and tested beside the existing diff.
- Update `docs/guides/boards.md` where it describes the change marks.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Unit tests of the diff: removed nodes and edges are reported by id, and
      removing a node reports its edges as removed
- [x] Pane tests: after an update that removes a node, a ghost of it (and of
      its edges) is drawn at its previous place and is gone after its
      duration (fake timers); the ghost is not a `board-node` and is hidden
      from assistive technology; the first board shown has no ghost

### Before merge (human-verified)

## Notes

- Keep `BoardView.tsx` under the file-length limit; put the ghost drawing in
  its own module if it grows.
