---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check && ! grep -rqE "mintedEdges|renameEdges" frontend/packages/apps/web/src/features/board/'
assignee: null
branch: task/1220-0115-keep-an-edges-id-when-undo-brings-it-back
created_at: 2026-12-19T16:15:00Z
updated_at: 2026-12-19T16:37:53Z
---

# feat(board): keep an edge's id when an undo brings it back

## Overview

Edge ids on a board are always minted by Delta: `add-edge` takes no `id`
(`backend/crates/domain/delta-model/src/board/board_op.rs`,
`backend/crates/gateway/delta-wire/src/board_api/board_op.rs`). So when a
person removes an edge in the board pane and undoes it, the edge comes back
under a new id. The pane's undo history works around this by rewriting the
ids in its entries (`renameEdges` / `mintedEdges` in
`frontend/packages/apps/web/src/features/board/history.ts`), but the agent,
which read the board before, still holds the old id, and an operation it
sends with that id finds no edge.

Edge ids are about to carry more than they do now: comments will be attached
to nodes and edges by id, so an edge that keeps its meaning must keep its id.
This task lets a caller give an edge's id, as `add-node` already lets it give
a node's, and makes the pane's undo and redo bring edges back under their old
ids.

## Specification

- `add-edge` takes an optional `id`, with the same rules as `add-node`'s
  (`apply.rs`): a given id is checked with `check_id` for the edge kind, an
  id that already exists on the board is refused with
  `BoardError::DuplicateEdge`, and with no id one is minted as now. Wire
  form: `{"op": "add-edge", "id"?, "from", "to", "label"?}`. The generated
  TypeScript type follows.
- `delta-board add-edge` takes `--id <id>`, as `add-node` does.
- The pane's undo of an edge removal and of a node removal (which brings back
  the node's edges), and redo of an edge addition, send the edge's old id.
  Remove the id rewriting from the history (`renameEdges`, `mintedEdges` and
  their callers and tests); an entry's ids stay valid as they are.
- When the id an undo sends is already taken (the agent added an edge with
  that id in between), the server refuses the batch; the pane already
  handles a refused undo (shows a message and drops the entry), so keep that
  path and cover it with a test for this case.
- Docs: `docs/guides/api/boards.md` (the operation table), `docs/guides/board-cli.md`
  (`add-edge`), `docs/guides/boards.md` if it describes undo and edge ids,
  and the skill (`backend/crates/gateway/board-client/skill/SKILL.md`), which
  says ids are minted by Delta.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Model tests: `add-edge` with a given id keeps that id; a given id that
      already exists is refused with `DuplicateEdge`; a malformed id is
      refused with `InvalidId`; with no id one is minted as before
- [x] Wire tests: `add-edge` with and without `id` reads into its domain twin,
      and an unknown field is still refused
- [x] CLI tests: `add-edge --id <id>` sends the id
- [x] History tests: undoing an edge removal, and undoing a node removal that
      took edges, re-adds those edges under their old ids; redoing an edge
      addition re-adds it under the same id
- [x] Pane test: an undo refused because its edge id is taken shows a message
      and drops only that entry
- [x] The history no longer rewrites edge ids (`mintedEdges` and
      `renameEdges` are gone from `features/board/`; gate in `check_command`)
