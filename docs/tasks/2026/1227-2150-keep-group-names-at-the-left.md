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
branch: task/1227-2150-keep-group-names-at-the-left
created_at: 2026-12-27T12:50:43Z
updated_at: 2026-12-27T13:05:37Z
---

# feat(board): keep a group's name at the top left, and arrows clear of it

## Overview

A group's name moved to the right where an arrow came into its frame at the top
left, so names stood in different places, and one could end up right beside an
arrow and its label. The name now always stands at the top left of the frame,
and the arrows are laid out to come in beside it.

## Specification

Everything is in `frontend/packages/apps/web/src/features/board/`.

- **The name's box is always at the left of the strip at the frame's top.**
  `placeName` no longer takes routes.
- **An edge from outside into the first lane of a group comes in on the right
  of that lane**, down the gutter there, rather than at the left border of the
  lanes, which is under the group's name. An edge into any other lane comes in
  as before, and so do edges into lanes that are in no group.
- **Where an edge would still run through a name, what is in that frame moves
  to the right**, as far as it must for every edge to pass at the right of the
  name with 12 px between them. `groupWrap.ts` gives the frame wider padding at
  the left and has ELK lay the run out again; the deepest such frames come
  first, as moving what is in one can clear the name of the frame around it.
  The number of further runs is bounded. If an edge still crosses a name after
  them, the name is drawn over it, as now.
- The room that a frame has for parts laid out apart (see `groupRoom.ts`) still
  holds them with no edge through them.
- `LAYOUT_ENGINE` gets a new name, since the pictures differ.
- A layout in which no edge comes near a name is as before, unless an edge goes
  into the first lane of a group, and a board without groups is as before.

### Docs

`docs/guides/boards.md`, under reading a board with groups: where a name
stands. `docs/guides/api/boards.md`: the engine name in its example.

Out of scope: where edge labels go.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Layout tests: with an edge from outside into the first lane of a group,
      the name is at the top left, and the edge comes in at the right of it and
      of the lane's name
- [x] Layout tests: with an edge from outside to a small node in a group with a
      long name, the name is at the top left and the edge passes at its right
      with the space kept
- [x] Layout tests: the same holds for a group in a group whose edge comes in
      through both frames, and for a frame that also has parts no edge leaves
- [x] Layout tests: a board where no edge comes near a name takes no further
      run of ELK
- [x] Layout tests: on these boards the checks of a layout with groups find
      nothing wrong, and two runs give the same result
- [x] Layout tests: a layout of 60 nodes in 12 groups still takes well within a
      second
