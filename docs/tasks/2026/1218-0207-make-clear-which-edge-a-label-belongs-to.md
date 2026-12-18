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
branch: task/1218-0207-make-clear-which-edge-a-label-belongs-to
created_at: 2026-12-18T02:07:00Z
updated_at: 2026-12-18T03:02:23Z
---

# feat(board): keep each edge label on its own edge, and highlight an edge on hover

## Overview

The board pane draws each edge along the orthogonal route elkjs gives it and
puts the edge's label at the middle of that route afterwards (`midpoint` in
`frontend/packages/apps/web/src/features/board/layout.ts`, used by
`RouteEdgeView` in `BoardView.tsx` and by `drawingBounds`). Two edges that
leave the same node share their first segment before they part, and the middle
of a route can fall on that shared trunk or on a bend. Tried by hand, a label
sat on the corner where two edges met and could belong to either.

Giving elkjs the labels so the layout places them was tried first and does not
fit the pane's stable layout: elkjs turns a centred label into a dummy node it
reads no seed for, so on every seeded re-layout the label dummies stack at one
side and every labelled route changes, and narrowing the spacing between layers
moves nodes on an unchanged board. So labels stay outside the layout, and this
task places each one on a part of its route that no other edge shares. It also
highlights an edge and its label while the pointer is over either.

## Specification

### Where a label goes

- For each edge, take the segments of its route and drop every part that lies
  on a segment of another edge's route (collinear and overlapping, within a
  pixel or so). Of what remains, take the longest straight piece and put the
  label at its middle.
- Prefer a piece long enough for the label's measured size along it when there
  is one; otherwise the longest piece.
- When nothing remains (the whole route is shared), fall back to the middle of
  the route's last segment, the one entering the target node.
- Compute the placement once per layout, from all routes, in one pure function
  beside `midpoint` in `layout.ts`; `RouteEdgeView` and `drawingBounds` use
  its result, so the fit-to-view bounds and the drawn labels agree. Remove
  `midpoint` if nothing else needs it.
- The layout itself (elkjs options, saved layouts) does not change.

### Hover

- While the pointer is over an edge's route (with a hit area a few pixels
  wider than the stroke) or over its label, draw that edge and its arrowhead
  with a heavier, accent stroke, and its label in the same accent. Other
  edges are unchanged, and the change mark keeps working alongside it.
- The pane stays read-only: hovering selects nothing, and pan and zoom work as
  before.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Unit tests of the placement: two edges that leave one node and share a
      trunk get labels on their own segments, not on the trunk; an edge whose
      route no other edge touches keeps its label on its route; an edge whose
      whole route is shared falls back to its last segment
- [x] `drawingBounds` includes each label at the placed position
- [x] Pane tests: hovering an edge's label, and hovering its route, marks that
      edge and only that edge
