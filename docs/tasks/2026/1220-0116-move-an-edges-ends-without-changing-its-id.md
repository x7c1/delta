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
branch: task/1220-0116-move-an-edges-ends-without-changing-its-id
created_at: 2026-12-19T16:16:00Z
updated_at: 2026-12-19T17:09:45Z
---

# feat(board): move an edge's ends without changing its id

## Overview

An edge on a board can have its label changed, but not its ends: `set-edge`
takes only a label (`backend/crates/domain/delta-model/src/board/board_op.rs`).
To put a new node between two connected nodes, the agent has to remove the
edge and add two new ones, so the edge's id is lost even though half of it
keeps its meaning. Comments will be attached to nodes and edges by id, and a
comment on that edge would be cut off from it.

This task lets `set-edge` move an edge's `from` and/or `to` end while the
edge keeps its id, and teaches the agent to insert a node between two nodes
by moving the existing edge's end and adding one new edge.

## Specification

- Domain: `BoardOp::SetEdge` gets optional `from` and `to`, and its label
  becomes "leave / clear / replace" like `SetNode`'s note
  (`Option<Option<String>>`). A `set-edge` that changes nothing is refused,
  as `delta-board set-node` already refuses one without fields; decide
  whether the model or only the CLI refuses it by following how `set-node`
  does it, and do the same. A new end must be a node on the board
  (`UnknownNode` otherwise), checked the same way `add-edge` checks its ends.
- Wire: `{"op": "set-edge", "id", "from"?, "to"?, "label"?}`; a missing field
  is left as it is and `"label": null` clears the label. A caller that sends
  `label` as today keeps working. The generated TypeScript type follows.
- What a person's or agent's change records: `OpDescription::EdgeSet` also
  tells the ends before the change when they moved, and `changes` prints a
  moved edge with its old and new ends
  (`backend/crates/gateway/board-client/src/output/changes_text.rs`). The
  record is stored as JSON in SQLite
  (`backend/crates/gateway/delta-sqlite/src/board_change_record.rs`); rows
  written before this change must still read.
- CLI: `delta-board set-edge <board> <edge-id> [--label <text> | --no-label]
  [--from <id>] [--to <id>]`, needing at least one of them.
- Skill (`backend/crates/gateway/board-client/skill/SKILL.md`): to put a node
  between two connected nodes, move one end of the existing edge to the new
  node and add an edge for the other half; keep the id on the half that
  carries the edge's meaning (its label, what was said about it). Do not
  remove and re-add an edge whose meaning continues, because things attached
  to an edge (comments, an earlier read of the board) find it by id.
- Pane: an edge whose ends moved is drawn between its new ends and marked as
  changed like other agent changes (`useChangeMarks.ts`); the layout keeps
  the other nodes where they were, as it does for an added edge. The pane's
  undo history builds its reverse `set-edge` with an explicit `label`, so a
  label edit still reverses exactly.
- Docs: `docs/guides/api/boards.md`, `docs/guides/board-cli.md`.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Model tests: `set-edge` moves `from`, `to`, or both and the edge keeps
      its id and label; a new end that is not on the board is refused with
      `UnknownNode`; a label-only `set-edge` behaves as before; a `set-edge`
      that changes nothing leaves the edge as it is (the CLI refuses it, as
      it refuses an empty `set-node`)
- [x] Model tests: the description of a moved edge names its ends before and
      after
- [x] Wire tests: `set-edge` with each combination of `from`, `to` and
      `label` (missing, `null`, a string) reads into its domain twin
- [x] SQLite tests: an `EdgeSet` record written in the old form (no ends)
      still reads, and a moved edge's record round-trips
- [x] CLI tests: `set-edge --from` / `--to` send the ends; `set-edge` with no
      option is refused with a usage message; `changes` prints a moved edge
      with its old and new ends
- [x] Pane test: an agent's `set-edge` that moves an edge's end draws the
      edge between the new ends and marks it as changed
