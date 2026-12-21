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
branch: task/1221-1803-reflow-the-board-on-every-edit
created_at: 2026-12-21T18:03:15Z
updated_at: 2026-12-21T18:38:08Z
---

# feat(board): lay the board out afresh on every edit, in a worker with a time limit

## Overview

All paths below are under `frontend/packages/apps/web/src/features/board/`
unless they say otherwise.

Today `layout()` (`layout.ts`) lays a board out with ELK's layered algorithm
and, once a previous layout exists, seeds every node with its previous
position and switches cycle breaking, layering, crossing minimisation and node
placement to `INTERACTIVE` (`INTERACTIVE_OPTIONS`, `seedPositions`). That
keeps nodes put, but the routes degrade with every edit: a long edge's
intermediate points have no seed, and the order in which edges enter a node's
side is not re-chosen to reduce crossings. Measured on two sample boards by
routing crossings, one edit took the interactive layout from 0 to 6 and from 1
to 23 crossings, growing with further edits, while laying the same boards out
from scratch stayed at 0–2 crossings and moved only part of the nodes (1–15
per edit, after removing the overall shift by the median displacement). On a
real 4-node, 5-edge board the interactive layout gave 5 crossings and a long
detour where a fresh layout gave 0. A reader would rather the picture
rearrange than have to untangle it by eye, so the board is to be laid out
afresh on every edit.

Change the layout as follows.

1. **Always lay out from scratch.** `elkLayout` stops using
   `INTERACTIVE_OPTIONS` and seeds; every run uses `BASE_OPTIONS` and passes
   no node coordinates to ELK. Remove `INTERACTIVE_OPTIONS`,
   `seedPositions` and `SEED_GAP`. The same nodes, edges and sizes must give
   the same layout every time (ELK's layered algorithm is deterministic for a
   given input order; keep the input order the board's order), so a board
   that has not been edited does not move.
2. **Use the previous layout only to keep the picture from jumping as a
   whole.** Keep `anchorShift` (the median displacement of the nodes both
   layouts share) and the `translate` that applies it. The existing
   animation of moved nodes (`MOVE_MS` in `BoardView.tsx`) stays as it is and
   is how the reader follows what moved. Bump `LAYOUT_ENGINE` (to
   `elk-layered/2`), since what `layout` does with `previous` changed. Remove
   what only served seeding and no longer changes the result: the
   remembered positions of removed nodes (`goneNodes.ts`, and its use in
   `useBoardLayout.ts`) only fed seeds — re-check this, and if it now affects
   nothing but the anchor shift, remove the module and its tests. Keep the
   layouts kept across reloads (`keptLayouts.ts`) and the in-page
   `layoutMemory`, since the anchor shift reads them, and update their doc
   comments to say what they are now for.
3. **Keep `straightenJogs`** (`straighten.ts`) as a post-processing step: it
   is cheap and harmless on a fresh layout. Update the doc comments of
   `layout` and `straightenJogs` that explain it by seeds. Do not add any
   other route post-processing (straightening detours, swapping crossing
   entries) in this task.
4. **Run ELK in a Web Worker, so a layout never blocks the pane.** Use
   elkjs's worker build (`elkjs/lib/elk-api.js` with a `workerFactory` that
   creates a `Worker` from `elkjs/lib/elk-worker.min.js` via
   `new Worker(new URL(..., import.meta.url))`, or an equivalent Vite worker
   import) instead of `elkjs/lib/elk.bundled.js` on the main thread. The
   worker must be a same-origin file emitted by the build, not a `blob:` or
   `data:` URL: the page's Content-Security-Policy (`index.html`,
   `vite.config.ts`, and the header in
   `backend/crates/apps/delta-server/src/app/static_web/index_page.rs`) has
   no `worker-src`, so workers fall back to `script-src 'self'`; do not widen
   the policy. Keep ELK out of the main chunk, and update the chunk budget in
   `vite.config.ts` (`CHUNK_BUDGETS_KB`) to name the chunk the worker build
   produces, with the same kind of comment. `layout.ts` stays the only module
   that imports `elkjs` (the existing test that checks this must keep
   passing; widen it only to allow a worker entry file in the same feature
   directory if one is needed). Unit tests run where `Worker` does not exist:
   let the ELK engine be injected (or fall back to the in-process bundled
   build when `Worker` is undefined) so `layout.test.ts` keeps exercising the
   real elkjs.
5. **Put a time limit on each layout.** When a layout takes longer than
   `LAYOUT_TIMEOUT_MS` = 3000 ms and a previous picture of the same board is
   on screen, stop waiting: terminate the worker (so it stops using the CPU;
   the next layout starts a new one), keep showing the previous picture, and
   log the timeout with `console.warn` naming the board path and the node and
   edge counts. When no picture of the board has been shown yet, there is
   nothing to keep, so the first layout waits without the limit (the pane
   stays in its pending state, and the worker keeps the page responsive). A
   layout that a newer edit superseded is dropped as today (the `cancelled`
   flag in `useBoardLayout.ts`); it need not terminate the worker.

Out of scope: nested layouts, the placement of nodes on a cycle (an entry
node can land mid-picture when an edge points back up; that is handled
separately), and any change to the saved board format, API or CLI.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A unit test lays out a board, then lays out the same board with that
  result as `previous`, and asserts that every node's rectangle and every
  route are identical: an unedited board does not move.
- [x] A unit test reproduces the detour the interactive layout made: a board
  whose layout with the old seeded options would route an edge around and
  across another (for example 4 nodes and 5 edges, edited by adding a node or
  edge after a first layout), and asserts that the result of `layout` with
  the first layout as `previous` has no two edge routes crossing except at
  shared endpoints.
- [x] A unit test asserts that with `previous`, the nodes both layouts share
  are shifted so that the median displacement on each axis is zero (the
  anchor shift), and that with `previous` of another `LAYOUT_ENGINE` name,
  `previousFromKept` returns `null`.
- [x] Tests that asserted seeded behaviour (nodes kept in place, a new node
  placed below its neighbours, a removed node coming back where it was) are
  removed or rewritten for the fresh layout; no test is skipped.
- [x] A unit test of the time limit, with an injected engine that never
  resolves: with a previous picture shown, `useBoardLayout` (or the function
  that wraps the engine) gives up after `LAYOUT_TIMEOUT_MS` (fake timers),
  keeps the previous picture, terminates the engine, and the next layout
  uses a new one; with no previous picture it keeps waiting.
- [x] The production build emits ELK as a separate worker file served from
  the same origin, within the chunk budget, and no source outside
  `layout.ts` (and a worker entry file beside it, if any) imports `elkjs`.
- [x] `make check` passes.

### Before merge (verified outside the check command)

- [x] On a running `make dev` with a board pane open, adding a node and an
  edge to a board re-lays it out with the moved nodes animated, the layout
  request runs in a worker (visible in the browser's devtools as a worker
  thread, and no CSP violation in the console), and the board's routes have
  no detour that a straight line would avoid.
