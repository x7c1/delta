---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && [ "$(wc -l < frontend/packages/apps/web/src/features/board/laneGrid.ts 2>/dev/null || echo 0)" -lt 400 ]'
assignee: null
branch: task/1230-0204-place-a-cycles-entry-first-and-split-lane-grid
created_at: 2026-12-30T02:04:00Z
updated_at: 2026-12-30T02:38:20Z
---

# fix(board): put the entry of a diagram with a cycle at the top, and split the lane layout by responsibility

## Overview

Two board layout changes, both in
`frontend/packages/apps/web/src/features/board/`.

1. **A diagram with a cycle puts its entry box in the middle.** In an
   infrastructure diagram whose edges run Internet → ALB → … → NAT → Internet,
   the edge back from NAT to Internet makes ELK's layered algorithm break the
   cycle somewhere that leaves Internet in the middle and ALB at the top,
   though Internet is where the diagram starts. Re-laying the board out on
   every edit does not change it. Make a box that starts the diagram come
   first: try ELK's cycle-breaking strategy
   (`elk.layered.cycleBreaking.strategy`, for example `MODEL_ORDER` or
   `DEPTH_FIRST` together with the board's node order, which the layout
   already feeds in board order), or constrain the entry to the first layer
   (`elk.layered.layering.layerConstraint: FIRST`) when it can be told
   apart. Decide which box is the entry by a rule that holds for any board
   (for example, the first box in the board's order that the cycle passes
   through, or a box with no incoming edges once back edges are set aside —
   `backEdges.ts` already finds those), and keep diagrams without cycles laid
   out exactly as today. If changing the layout options changes the stored
   layout's meaning, bump `LAYOUT_ENGINE` in `layout.ts` so old saved layouts
   are not reused.
2. **`laneGrid.ts` is 755 lines.** It assigns rows and columns to boxes in
   lanes, assigns the tracks edges run in, and draws the edges' routes. Split
   it into sibling modules by those responsibilities (keeping `laneGrid.ts`
   as the small entry point that composes them, or replacing it), with each
   module's own tests where they exist today. This is a pure move: lane
   layouts must come out exactly the same, which the existing lane layout
   tests (`laneLayout.test.ts` and friends) pin.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A layout test builds a board whose edges form a cycle back to its first
      box (Internet → ALB → app → NAT → Internet) and shows that box laid out
      in the first layer (above every other box in a top-down board)
- [x] The existing layout and lane layout tests pass unchanged, so diagrams
      without cycles and lane layouts come out as before
- [x] `laneGrid.ts` is under 400 lines (the `wc -l` gate in
      `check_command`), its responsibilities living in sibling modules
