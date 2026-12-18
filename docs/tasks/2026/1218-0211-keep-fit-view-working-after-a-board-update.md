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
branch: task/1218-0211-keep-fit-view-working-after-a-board-update
created_at: 2026-12-18T08:36:12Z
updated_at: 2026-12-18T09:16:09Z
---

# fix(board): keep the fit view control working after a board update

## Overview

The board pane's fit view control (React Flow's `<Controls>` in
`frontend/packages/apps/web/src/features/board/BoardView.tsx`) fits the
board while the first version is shown, but does nothing once the board has
been updated: a new layout, or the change marks being set or cleared.

Reproduced in a real browser: after an update, clicking fit view leaves the
viewport unchanged; zoom in and out still work, and the button is not covered.

The cause, from `@xyflow/react` 13.1.0 and `@xyflow/system` 1.0.2:

- `BoardView` rebuilds every node object in its `useMemo([placed, marked])`
  on each update.
- `adoptUserNodes` rebuilds an internal node for a new user node object,
  taking `measured` from `userNode.measured`, which is `undefined`.
- `useNodeObserver` re-measures a node only while it is not initialized
  (`width`/`height` given and `internals.handleBounds` set). Board nodes
  pass both `width`/`height` and explicit `handles`, so they are never
  measured again, and `measured` stays `undefined`.
- The store resolves a queued fit only when `nodesInitialized` (every visible
  node has `measured`), and `getFitViewNodes` keeps only measured nodes. So
  the fit stays queued and never runs; it may fire late, unexpectedly, when
  some node is next measured.
- The invisible bounds node has no `handles`, so it is re-measured and is
  not the problem.

## Specification

- Give every node `BoardView` hands React Flow (board nodes and the bounds
  node) an explicit `measured: { width, height }` equal to its layout
  rectangle, so React Flow treats it as measured after any update. The layout
  decides every size; nothing in the pane should depend on React Flow
  measuring the DOM.
- Say why in a comment beside the existing one on `handles` (React Flow drops
  `measured` when a node object is replaced and does not re-measure a node
  with explicit size and handles).
- The fit control then fits the current drawing (edge routes and labels
  included through the bounds node) after any number of updates.
- The first view's fit and the kept pan and zoom across later layouts do not
  change.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test that renders `BoardView`, updates the board, and asserts every
      node handed to React Flow carries `measured` equal to its width and
      height (a unit-level guard that runs in jsdom)
- [x] Existing board pane tests still pass

### Before merge (human-verified)

## Notes

- A browser-level test (Playwright: show a board, update it, pan, click fit
  view, assert `.react-flow__viewport`'s transform changed) would catch the
  real behaviour, but the mocked e2e has no board fixture yet; leave it out
  of this task.
