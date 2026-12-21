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
branch: task/1221-0700-straighten-small-edge-jogs
created_at: 2026-12-21T07:00:23Z
updated_at: 2026-12-21T07:20:05Z
---

# fix(board): straighten the small jogs ELK leaves in edges when it lays out from a previous layout

## Overview

All paths below are under `frontend/packages/apps/web/src/features/board/`.

When `layout()` (`layout.ts`) lays a board out with seeds from the previous
layout, it merges `INTERACTIVE_OPTIONS` into `BASE_OPTIONS`. That keeps every
node where it was (`elk.layered.nodePlacement.strategy: INTERACTIVE`), but ELK
still spreads the points where edges meet a node along the node's side, so the
x of an edge's start on one node and of its end on the next layer can differ by
a few pixels. The orthogonal router fills that difference with a small
horizontal jog between the layers, and an edge that could be one straight line
is drawn with a 1–3 px kink. Without seeds this does not happen, because node
placement aligns the nodes.

Observed on a real board laid out from its stored previous layout: an edge
routed `(113.3,278) (113.3,212) (110.8,212) (110.8,196)` (a 2.5 px jog) and
another with a 1.3 px jog. Laying the same board out without seeds gave no
jog.

Do not fix this in ELK's options. Switching node placement to `BRANDES_KOEPF`
or `NETWORK_SIMPLEX` removes the jogs but moves many nodes (up to 645 px on the
same board), which defeats keeping the previous layout; `elk.portConstraints:
FIXED_SIDE` had no effect.

Fix it by post-processing ELK's result in `layout.ts`:

- For each edge route, when its first or last bend is a horizontal jog
  narrower than 8 px (in the direction across the layers), and the jog can be
  removed by moving that end's endpoint along the side of its node — keeping
  the endpoint at least 8 px inside the side's ends — move the endpoint and
  drop the jog, so the route becomes straight there.
- Do not apply it when the moved endpoint would land on another edge's
  endpoint on the same side, or when the straightened segment would cross
  another node. Leave such a route as ELK gave it.
- Compute label placement (`placeLabels`) and the drawing's bounds
  (`drawingBounds`) from the corrected routes.
- Node positions are never changed by this step.

Guard: a layout without seeds is unchanged by this step where it has no jog
(the common case), and node positions in a seeded layout stay exactly where
`INTERACTIVE` placement put them.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A unit test builds a seeded layout whose ELK result has a jog narrower
  than 8 px (construct seeds and node sizes that reproduce it with the real
  elkjs, as `layout.test.ts` already does for other cases) and asserts that no
  edge in the result has a jog narrower than 8 px.
- [x] The same test asserts every node's position equals the one the seeded
  layout gave before the correction.
- [x] Unit tests on the correction function itself cover: a jog at the start,
  a jog at the end, a jog that cannot be removed because the endpoint would come
  within 8 px of the side's end, one that would collide with another edge's
  endpoint, and one whose straightened segment would cross another node — the
  last three leave the route unchanged.
- [x] `make check` passes.
