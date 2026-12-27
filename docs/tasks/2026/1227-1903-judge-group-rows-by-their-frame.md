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
branch: task/1227-1903-judge-group-rows-by-their-frame
created_at: 2026-12-27T10:03:08Z
updated_at: 2026-12-27T10:23:51Z
---

# feat(board): wrap a group's large groups by the shape of its own frame

## Overview

Groups that stand side by side in one group, each with an arrow from outside,
went on rows only when that brought the whole drawing nearer to three wide and
two high. Below something tall the drawing has about that shape already, so
they stayed in one long row. The frame that holds them now decides: they go on
rows when the frame comes nearer to that shape by it.

## Specification

Everything is in `frontend/packages/apps/web/src/features/board/`. In
`groupWrap.ts`, `joined` tries rows for all frames of a run of ELK at once and
judges them by the drawing. Instead:

- **What is judged depends on what the open parts of the frame hold.** Where one
  of them has a group or lanes, it is the frame. Where none has, it is the whole
  of what is laid out, as before: a few small nodes stay side by side in a
  drawing that is tall already.
- **Frames with groups or lanes in such a part are tried first, the deepest
  first**, as rows in one make the frame around it narrower. Those at one depth
  are tried together, and one by one only when that is not taken, so that a
  board with many frames does not need a run of ELK for each. The other frames
  are tried last, all together. What was taken before is kept while the next is
  tried, and the next is measured in the drawing it gave.
- Rows are tried only where what is judged is wider than 3:2, and taken only
  when they bring it nearer to 3:2 and make no more edges cross.
- No run of ELK is made that cannot change the result.
- `LAYOUT_ENGINE` gets a new name, since the pictures differ.
- Everything else that holds of a layout with groups still does.

### Docs

`docs/guides/boards.md`, under reading a board with groups: the sentence on when
such parts go on rows. `docs/guides/api/boards.md`: the engine name in its
example.

Out of scope: how closed parts are wrapped; filling the space that is left
beside or below a part in a frame.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Layout tests: on a board with a tall part above a group of three groups
      with lanes, each with an edge from that part, the three stand on more than
      one row, and their frame is nearer to 3:2 than in one row, though the
      drawing is then taller than 3:2
- [x] Layout tests: single nodes in a group that one node outside leads to stay
      side by side where the drawing is tall already
- [x] Layout tests: two frames, one in the other, are each judged by their own
      shape
- [x] Layout tests: on these boards the checks of a layout with groups find
      nothing wrong, and two runs give the same result; the tests of wrapping
      there are now still pass
- [x] Layout tests: a layout of 60 nodes in 12 groups still takes well within a
      second, and one with an edge from outside to every node needs no run of
      ELK for each group
