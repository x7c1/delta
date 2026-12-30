---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && [ "$(wc -l < backend/crates/gateway/delta-sqlite/src/store/tests/schema/mod.rs)" -lt 700 ] && ! grep -q "^fn downgrade_sql" backend/crates/gateway/delta-sqlite/src/store/tests/schema/mod.rs && [ "$(grep -rhcE "#\[(tokio::)?test" backend/crates/gateway/delta-sqlite/src/store/tests/schema/ | paste -sd+ | bc)" -ge 20 ]'
assignee: null
branch: task/1231-0412-wait-on-the-board-pane-and-split-schema-tests
created_at: 2026-12-30T19:09:50Z
updated_at: 2026-12-30T19:54:06Z
---

# test: give the region-crash e2e the board pane's wait, and split the schema tests' downgrade SQL

## Overview

Two test-only fixes, one in each part.

1. **The region-crash e2e waits on the board pane with the default
   assertion timeout.** `frontend/packages/apps/web/e2e/support/board.ts`
   gives the board pane `BOARD_DRAWN_TIMEOUT_MS` (30 s) to draw after it
   opens, because on a loaded machine the lazily loaded pane and the layout
   take longer than the default 5-second wait (see
   `docs/guides/development/e2e.md`), and extends the test's own time limit
   by the same allowance. The two tests in
   `frontend/packages/apps/web/e2e-fake/region-crash.spec.ts` open the pane
   and then wait for what it shows with the default timeout:
   - *a board the page cannot draw…* waits for the pane's `region-notice`
     ("This board could not be displayed.") after `board-toggle`, which
     appears only once the pane's code has loaded and the board failed to
     draw;
   - *a board whose code did not load is loaded when tried again* waits for
     the notice, and after "Try again" only for the board tab, not for the
     board to be drawn.
   Give both waits the same allowance as `waitForBoard` (and the same
   extension of the test's time limit), sharing the code rather than copying
   the constant: for example, move the allowance and a helper that waits on
   the pane (drawn, or showing its notice) to a module both suites import,
   or let `e2e-fake` import `e2e/support/board.ts` if the suites' configs
   allow it. After "Try again", wait until the board is drawn
   (`waitForBoard`) rather than only for the tab. Keep each test's
   assertions otherwise as they are.
2. **`backend/crates/gateway/delta-sqlite/src/store/tests/schema/mod.rs` is
   979 lines**, close to the 1000-line limit `check-backend-file-length`
   enforces. Most of it is `downgrade_sql(version)` (the SQL that puts a
   current database back to how an older binary left it) and the tests of
   each migration version that use it. Move `downgrade_sql` into a sibling
   module of its own (split further by version if one module would still be
   long), and move the per-version migration tests (`a_v3_database_…` to
   `a_v8_database_…`) into sibling modules grouped by what they check, as
   the directory already does for `board_seen_seeding.rs` and friends. This
   is a pure move: no test is removed, renamed in meaning, or weakened, and
   the number of tests `cargo test -p delta-sqlite` runs stays the same.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `store/tests/schema/mod.rs` is under 700 lines and no longer defines
      `downgrade_sql` (the `wc -l` and `grep` gates in `check_command`); the
      SQL lives in a sibling module the version tests import
- [x] Every test that was in `store/tests/schema/` still runs and passes
      under `make check`: the directory still holds at least the 20 test
      functions it held before (the count gate in `check_command`)
- [x] Both tests in `e2e-fake/region-crash.spec.ts` pass under `make check`,
      waiting on the board pane with the shared allowance instead of the
      default assertion timeout, and the second waits until the board is
      drawn after "Try again"
