---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/0102-0307-settle-the-board-view-under-load
created_at: 2027-01-01T18:07:29Z
updated_at: 2027-01-01T20:30:00Z
---

# test(e2e): wait for what the board view depends on instead of a fixed settle window

## Overview

`frontend/packages/apps/web/e2e/board-view.spec.ts` test "a board comes back
as it was panned and zoomed" fails under `make -j4 -O check` on a 4-CPU
machine, and passes when the spec runs alone (three runs of the spec alone:
all 12 tests passed each time). The failure is the `settled(page)` call right
after the mouse-wheel zoom (`await page.mouse.wheel(0, -200); const zoomed =
await settled(page);`): within 5 seconds it never reads the same
`.react-flow__viewport` transform twice in a row at its 300 ms interval.

`settled` is a fixed-window heuristic: it polls the transform every 300 ms and
gives up after a hard-coded 5 seconds. Other tests in the same spec use it too.

Reproduce the failure under load first, and measure before changing anything.
Tell apart the candidate causes:

- the transform really keeps moving (an animated zoom or a fit that runs again
  and again, e.g. because a re-layout or a resize fires while the machine is
  loaded),
- reading it is slow (each `evaluate` round trip takes long enough under load
  that two reads never land within the window),
- the zoom happens before the board has finished its layout or its initial fit,
  so the fit moves the view after the wheel.

Then fix what the measurement points at:

- Do not only lengthen a fixed timeout. Wait for what the test depends on —
  the board being drawn (`waitForBoard` in `e2e/support/board.ts`), the zoom
  step being decided, an animation having ended — rather than a window of
  time. Where a long wait on the board pane is needed, use that module's
  `boardPaneTimeout` allowance (exported if it is not yet).
- Do not reduce what the tests assert. Every test that uses `settled` must be
  covered by the same fix.
- If the cause is in the app (for example the pane fitting the view again
  after the user zoomed), fix the app, and cover that with a unit test where
  one can express it.

Record what was measured (the cause, with the numbers that showed it) in the
final report, so the PR can state it.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `make -j4 -O check` passes with the board-view spec included, and the
      spec's tests still assert the same outcomes (fitted view with a margin,
      zoom kept per board across a tab switch and a reload, zoom steps).
- [x] No test in `frontend/packages/apps/web/e2e/` waits for the board view to
      settle with a hard-coded window of time in place of a condition the test
      depends on.

### Before merge (verified outside the check command)

- [x] With the machine loaded the way `make -j4 -O check` loads it (run
      `make -j4 -O check` alongside), `e2e/board-view.spec.ts` runs at least 10
      times in a row with no failure; the PR states the load and the count.
