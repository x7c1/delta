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
branch: task/1225-1227-draw-board-lanes-as-columns
created_at: 2026-12-25T03:27:27Z
updated_at: 2026-12-25T04:19:03Z
---

# feat(board): draw a board's lanes as columns

## Overview

A board can group its nodes into lanes, but the pane draws it as if it had
none. This task lays such a board out so that each lane is a column, in the
board's order from left to right, with its nodes inside it and each step below
the one before it, and draws the lanes behind the nodes with their names. A
diagram of who does what, or of a flow across systems, can then be read by
column. A board without lanes looks exactly as before.

## Specification

- Layout (`frontend/packages/apps/web/src/features/board/`): the layout
  boundary stays as it is. `layout` takes a board and sizes and returns
  positions; nothing outside it computes any. Add the lane layout as a module
  of its own beside `layout.ts`, which stays the only importer of ELK.
  - A board with no lanes takes the path it takes today, with the same result.
  - Otherwise the nodes in a lane are placed on a grid: lanes are columns,
    steps are rows. The rest of the board is laid out by ELK, which sees the
    grid as one node with a fixed port per edge that crosses its border, so a
    board may mix nodes in lanes with nodes in none.
  - A node's step is one more than the highest step among the nodes in lanes
    with an edge to it. An edge that would close a cycle, taking the board's
    edges in order, is a step back and does not count.
  - Nodes of one lane on one step stand side by side, and the lane widens.
  - Nodes in a lane with no edge to or from another node in a lane are stacked
    down their lane, in the board's order, so that lanes used only to
    categorise stay narrow.
  - A lane with no nodes keeps a column wide enough for its name.
  - Edges run orthogonally, in the gaps between rows and the gutters between
    lanes. No edge runs through a node that is not its own end, and no two
    edges run along one another except where they leave or enter the same node
    together. That holds too for edges leaving the grid, whose parts inside
    and outside it meet without overlapping another edge's.
  - A labelled edge gets room for its label: a label drawn between two
    columns does not cover a node. `placeLabels` still places it, so the label
    sizes are passed into the layout.
  - The result is deterministic, and the work is bounded: no search over
    orderings.
  - `BoardLayout` also gives each lane's rectangle, by lane id. The drawing's
    bounds take them in. Saved layouts keep only node rectangles, as today;
    `LAYOUT_ENGINE` gets a new name.
- Drawing:
  - Each lane is a quiet band behind the edges and nodes, with its name at the
    top, in the theme's colours and legible in every appearance. Bands take no
    pointer events: clicking, double-clicking and panning on one act as on
    empty space.
  - A name too long for its column is cut short with an ellipsis, with the
    whole name in its tooltip only if that needs no pointer handling on the
    band; otherwise the column widens to the name, up to the width a node's
    text may take.
  - While nodes glide to a new layout, the bands move with them, or are hidden
    as the edges are; with reduced motion they jump.
  - A lane is announced to assistive technology by its name.
- A removed node that is shown in place for a moment keeps its lane; a lane
  that was removed goes at once, and what was in it is laid out without it.
- Docs: `docs/guides/boards.md` (what a lane is, how a board with lanes is
  laid out and read).

Out of scope: any way to add or change lanes in the pane, `delta-board`
commands and output, and the skill.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Layout tests on a flow over three lanes with a branch, a step back and
      two edges out of one node: every node lies within its lane's rectangle,
      lanes do not overlap and are in order, every edge that is not a step
      back goes down
- [x] Layout tests: no edge crosses a node that is not its end, no two edges
      overlap away from a shared end, and no label covers a node, on that
      board, on one mixing nodes in lanes with nodes in none (two edges
      leaving one node of the grid for nodes outside it), on one with an edge
      across several lanes, and on a generated board of 25 nodes in 5 lanes
- [x] Layout tests: unconnected nodes of a lane are stacked; an empty lane has
      a column; two runs give the same result; the layout of a board without
      lanes is unchanged
- [x] View tests: each lane is drawn with its name behind the nodes, and a
      double-click on a band adds a node as one on empty space does
- [x] End-to-end: a board with lanes shows its columns in order, each node in
      its own
