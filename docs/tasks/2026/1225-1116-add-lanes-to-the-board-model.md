---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-lanes
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1225-1116-add-lanes-to-the-board-model
created_at: 2026-12-25T02:16:03Z
updated_at: 2026-12-25T03:15:13Z
---

# feat(board): let a board group its nodes into lanes

## Overview

A board can say which nodes exist and what connects to what, but not whom or
what a node belongs to, so a diagram whose point is who does each step cannot
be drawn. This task adds lanes to the board's meaning: a board holds an
ordered list of lanes, left to right, and a node may belong to one of them. It
covers the model, the board file, the operations of both board APIs, the
record of changes and the browser's undo history. Drawing lanes, the
`delta-board` commands and the pane's editing come in later changes.

## Specification

- Model (`backend/crates/domain/delta-model/src/board/`):
  - A lane has an id and a one-line label, under the same rules as a node's.
    Lane ids are unique among lanes. `Board` holds `lanes` in left-to-right
    order; it may be empty.
  - A node has an optional lane, which must name a lane of the board. Edges
    have none.
  - No coordinate and no index is stored: a lane's place is its place in the
    list.
- Board file (`backend/crates/gateway/board-file`): `lanes`
  (`{"id", "label"}`, one per line) is written between `title` and `nodes`,
  and a node's `lane` after its `note`. A board with no lanes is written
  without the `lanes` key, and a node with no lane without `lane`, so every
  existing file renders byte for byte as before. The format version stays 1:
  no release has shipped boards.
- Operations, in the domain, on the wire and in both APIs that take them:
  - `add-lane`: `label`, optional `id` (minted as `l-<token>` when absent),
    optional `before` (the lane it goes in front of; the right end when
    absent).
  - `set-lane`: `id`, and `label` and/or `before`. `"before": null` moves it
    to the right end; a missing field is left. A `before` naming the lane
    itself leaves it where it is.
  - `remove-lane`: `id`. Its nodes stay on the board, in no lane: they carry
    comment threads, and removing a column must not take those away. The
    answer names the nodes that lost their lane, in board order.
  - `add-node` and `set-node` take an optional `lane`; `"lane": null` in
    `set-node` takes the node out of its lane.
  - An unknown lane and a lane id already in use are refused with a kind of
    their own (`unknown_lane`, `duplicate_lane`), as nodes and edges are. A
    batch stays all or nothing, and may name a lane it added earlier.
- Record of changes: every lane operation, and a node's change of lane, reads
  as one self-contained line naming the labels as they were, in the style of
  the existing lines (for example
  `moved node n-1a2b "Pack" from lane "Shop" to lane "Warehouse"`). A
  `set-node` that changes several fields still reads as one line.
- Browser: the generated wire types, the API mocks (`boardOps.ts`) and the
  undo history (`features/board/history.ts`) know the new operations. Undoing
  a removed lane brings it back with its id, label and place and puts its
  nodes back in it; undoing a removed node restores its lane; undoing a moved
  or renamed lane, or a node's change of lane, restores what was there.
- What the browser compares to mark changes (`features/board/changes.ts`)
  counts a node's change of lane as a change of that node.
- Docs: `docs/guides/api/boards.md` (format, operations, error kinds),
  `docs/guides/board-cli.md` (the lines of `changes`, and the operations that
  `apply` takes).

Out of scope: the layout and the drawing of lanes, new `delta-board` commands
and options, the output of `delta-board show`, the skill, and any control in
the pane.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Model tests: adding (at the end, before another lane, with and without
      an id), renaming, moving (before another, to the end, before itself) and
      removing a lane; a removed lane's nodes stay with no lane and are named
      in the answer; a node is added in a lane, moved to another and taken out
- [x] Model tests: a duplicate lane id, an unknown lane in `before`,
      `add-node`, `set-node`, `set-lane` and `remove-lane`, and a board read
      with a node naming a missing lane are each refused with their own error
- [x] File tests: a board with lanes renders and parses back unchanged, one
      lane per line; the existing example without lanes still renders byte for
      byte as it did
- [x] Server tests: both APIs apply a batch that adds a lane and nodes in it,
      return the lanes and each node's lane on reading, and answer a refused
      lane operation with its kind
- [x] Change-record tests: each lane operation and a node's change of lane
      read as specified
- [x] History tests: undo and redo of each new operation, including a removed
      lane whose nodes return to it and a removed node that returns to its lane
