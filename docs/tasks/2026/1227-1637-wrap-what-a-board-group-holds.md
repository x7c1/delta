---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-groups
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1227-1637-wrap-what-a-board-group-holds
created_at: 2026-12-27T07:37:39Z
updated_at: 2026-12-27T08:08:39Z
---

# feat(board): wrap what a group holds onto rows

## Overview

Whatever no arrow joins in a group stands in one row, however many there are,
so a group of a few large groups grows into a strip that is hard to read. This
task wraps it onto rows instead. Nobody gives a number of columns: the rows
break where the frame comes nearest to three wide and two high, by the sizes of
what is in it. A board without groups looks exactly as before.

## Specification

Everything is in `frontend/packages/apps/web/src/features/board/`. The wrapping
is a module of its own, between `layoutWithGroups` and its call of ELK, in the
terms of `graph.ts`; `layout.ts` stays the only importer of ELK besides the
worker.

A **part** is what edges join, at any depth, among the things directly in one
group (nodes, groups, the grid of its lanes), or in no group. One nothing joins
is a part by itself. A part is **closed** when no edge leads from it out of the
group.

- **Closed parts are laid out one by one, from the inside out, and stood on
  rows**, left to right in the board's order, their tops level and with their
  own widths. Those with a shape of their own (groups, grids, joined nodes) come
  first, and the single nodes after them on rows of their own.
- **The rows break where the frame, its padding and name included, comes nearest
  to a ratio of 3:2.** What fits in one row of 400 px is not broken. The parts in
  no group are treated the same, on a board that has groups.
- **Where a group holds parts that are not closed too, those are laid out by ELK
  as today, and the closed ones go all to their right or all below them**,
  whichever wastes less of the frame and comes nearer to 3:2. An edge that
  leaves the frame downwards passes beside what is below, never through it. The
  room for them is kept in the frame, so that nothing outside the group lies
  there and the layers of the other parts do not stretch.
  - What is not closed does not drift to one side when the rest goes below it:
    it stands at the left of the frame or in its middle.
- **Several parts of a group that are not closed**, as six groups that one node
  outside leads to, **are put on rows too, when the drawing as a whole comes
  nearer to 3:2 by it**; a drawing that is tall already stays as it is. ELK
  still places them and routes the edges between them: it is given edges from
  one row to the next that are never drawn or returned. Their order within a
  row is ELK's.
- Everything that holds of a layout with groups today still does: what a group
  holds lies in its frame and nothing else does, no edge crosses a node or runs
  along another, routes are horizontal and vertical, names and labels stay
  clear, a frame is as wide as its name needs, and the result is deterministic.
- The time limit of a layout covers all its runs of ELK together, not each. A
  board of 60 nodes in 12 groups is laid out well within a second.
- `LAYOUT_ENGINE` gets a new name, since the pictures differ.

### Docs

`docs/guides/boards.md`, under reading a board with groups: how what no arrow
joins is wrapped, and that adding something can move a break and with it what
follows. `docs/guides/api/boards.md`: the engine name in its example.

Out of scope: a setting for the ratio, a width or a number of columns; the
layout of boards without groups; the order of lanes and the layout inside a grid.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Layout tests: six groups of joined nodes in one group, and in none, stand
      on more than one row, in the board's order, tops of a row level, and the
      frame is nearer to 3:2 than one row would be; so do twelve single nodes of
      mixed widths; three small nodes stay in one row
- [x] Layout tests: a group with a joined part that is tall and narrow has the
      rest at its right, and one with a wide and low part has it below, neither
      with a gap as wide as a node at the left of everything
- [x] Layout tests: six groups that one node outside leads to stand on more than
      one row; the infrastructure diagram, tall already, keeps its shape
- [x] Layout tests: on each of these boards, one whose edges go on to nodes
      below the group, and one where a group with lanes is among those wrapped,
      the checks of a layout with groups find nothing wrong, no two edges cross
      that need not, and two runs give the same result
- [x] Layout tests: the time limit covers a layout of several runs of ELK as a
      whole
- [x] Layout tests: a board without groups is laid out as before
- [x] End-to-end: a board with several large groups in one group shows them on
      more than one row
