---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [user-experience, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/0101-1652-keep-comment-badges-off-neighbouring-edge-labels
created_at: 2027-01-01T07:52:23Z
updated_at: 2027-01-01T08:26:22Z
---

# fix(board): space edge labels so a comment badge never covers the label beside it

## Overview

An edge label with comments shows a 24 px comment badge at its top-left
corner. At 100 % zoom the badge reaches 17 px out past the label's box
(`COMMENT_BADGE_OVERLAP` in
`frontend/packages/apps/web/src/features/board/BoardEdgeView.tsx`). Labels
placed side by side are kept only 12 px apart (`LABEL_APART` in
`frontend/packages/apps/web/src/features/board/labelPlaces.ts`), so the badge
overlaps the neighbouring label by up to 5 px. The layout does not know the
badge is there.

Fix it by spacing the labels and edges, not by moving the badge:

- Widen the gap between labels placed side by side to one the badge fits in
  (about 21 px). `LABEL_APART` is also the gap between a label and other
  edges; split the constant so that gap does not grow too.
- Include the badge's room in the label boxes handed to the layout, so edges
  move apart as far as the labels need. This must hold on a plain board, with
  lanes (`laneRoom.ts`), and with groups.
- Keep the room whether or not the label has comments. Reserving it only for
  labels with comments would move the diagram when a comment is added or the
  comment drawer opens.
- The badge stays 24 px on screen at any zoom, so it still overlaps when zoomed
  out. Do not adapt the spacing to small zoom levels.
- The badge also sticks out about 16 px above the label. Do not widen the
  vertical spacing, since that would stretch diagrams vertically.

Reproduce the overlap in a test first: two labels side by side, both with
badges, overlap at 100 % zoom before the fix and do not after it.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A layout test places two edge labels side by side with the badge's room
      and asserts that, at 100 % zoom, neither label's badge overlaps the other
      label. The test fails on the code before this change.
- [x] The gap between a label and other edges is unchanged: a test, or the
      existing label-placement tests, still assert the old distance for it.
- [x] The badge's room is reserved on a plain board, with lanes and with groups;
      a test for each asserts it.
- [x] A board's layout is the same with and without comments on its edge
      labels; a test compares the two layouts.

### Before merge (verified outside the check command)

- [x] Render the same board with side-by-side edge labels on `main` and on
      this branch (for example in `make mock`, or with a board fixture in a
      Playwright page). Compare screenshots at 100 % zoom and describe in the PR
      how far the labels moved apart and how the edges now run.
