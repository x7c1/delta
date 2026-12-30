---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && sed -n "/^  pull_request:/,/^  workflow_dispatch:/p" .github/workflows/bundle.yml | grep -qE "^ *- rust-toolchain\.toml" && grep -q -- "--bypass-lock" frontend/packages/apps/web/playwright.real.config.ts && grep -q "DELTA_HOME" frontend/packages/apps/web/e2e-fake/support/server.ts && grep -q "DELTA_HOME" scripts/e2e-real-claude.sh && ! grep -rq "BASE_PARENT" backend/crates/domain/delta-usecase/src/interactor/routing/tests/'
assignee: null
branch: task/1230-0238-fix-build-and-test-gaps
created_at: 2026-12-30T02:38:00Z
updated_at: 2026-12-30T03:09:51Z
---

# build: close the gaps in the build and test tooling

## Overview

Eight small gaps in Delta's build and test tooling. Fix all of them in this
change.

1. **`make desktop` fails only after building the web app.** `desktop-build`
   in the `Makefile` builds the web app and collects the licences before it
   calls `cargo tauri build`, so a machine without the Tauri CLI finds out
   minutes later with `error: no such command: tauri` and no hint. Check for
   `cargo tauri` first and, when it is missing, stop with the install command
   (`cargo install tauri-cli --version '^2.12.6' --locked`), as
   `scripts/gen-icons.sh` already does. On Linux also check
   `pkg-config --exists webkit2gtk-4.1` first and point to
   `scripts/setup-system.sh` when it is missing. Make the checks a script or
   target that a test can run against a stubbed `PATH` (the repository already
   tests its scripts with stubs, as `check-workflow-pins-test` does), and add
   that test to `make check`.
2. **A toolchain-only pull request does not run the bundle workflow.** The
   licence list now depends on the notice the Rust toolchain carries, but
   `.github/workflows/bundle.yml`'s `pull_request.paths` does not list
   `rust-toolchain.toml`. Add it.
3. **The board e2e tests can time out under load.** Under a parallel Rust
   build, the board's first render in `e2e/board-view.spec.ts` (and three
   other board specs) took about 6.4 s against a 5-second wait (about 1.8 s
   when idle). Make them not depend on the machine's speed: for example, load
   the board pane's lazy chunk when the dev server starts or when the page
   loads in e2e, or wait for the specific state the test needs with a timeout
   sized to the work, commented. Do not raise the global timeout.
4. **The real-agent canary's Vite refuses to start while `make dev` or
   `make mock` runs.** `frontend/packages/apps/web/playwright.real.config.ts`'s
   `webServer.command` lacks `--bypass-lock`, which the other Playwright
   configs pass; its comment says it does not collide with `make dev`. Add
   the flag.
5. **The fake-mode e2e and the real-agent canary read the developer's
   `~/.delta` as Delta's home.** `frontend/packages/apps/web/e2e-fake/support/server.ts`
   and `scripts/e2e-real-claude.sh` do not pass `DELTA_HOME`, so now that
   sessions can clone into the home, a test run can read or write the
   developer's real clones. Point `DELTA_HOME` at the run's own directory in
   both (and in `scripts/e2e-real-codex.sh` if it has the same gap).
6. **A chunk over its own budget is reported against the wrong limit.** The
   error in `frontend/packages/apps/web/bundle-budget.ts` always names
   `BUNDLE_BUDGET_KB`, even for a chunk whose limit comes from
   `CHUNK_BUDGETS_KB` (ELK's worker). Name the limit that applied, and add a
   unit test for both messages.
7. **The fake store sorts open sessions twice.** In
   `backend/crates/domain/delta-usecase/src/interactor/testing/fake_store/sessions.rs`,
   `list_sessions_by_ids` builds rows already ordered by
   `recency_ordered_rows` and then orders them by creation again. The result
   is right; remove the redundant ordering so each step does one thing, and
   keep the test that pins the order passing.
8. **An erase test constant keeps an old name.** `BASE_PARENT` in
   `backend/crates/domain/delta-usecase/src/interactor/routing/tests/support.rs`
   now holds Delta's home. Rename it (for example to `HOME`) together with
   the three tests that use it.

Update `docs/guides/development/` where it describes these targets and
variables.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A script test shows the desktop pre-flight check stops with the Tauri
      CLI install command when `cargo tauri` is missing, and with the
      `scripts/setup-system.sh` hint when `webkit2gtk-4.1` is missing on
      Linux, and passes when both are present; the test runs in `make check`
- [x] `bundle.yml` lists `rust-toolchain.toml` in its pull request paths, the
      canary's `webServer.command` passes `--bypass-lock`, and the fake-mode
      server and the canary script set `DELTA_HOME` (the `grep` gates in
      `check_command`)
- [x] The board e2e specs no longer rely on the default 5-second wait for the
      board's first render, and pass in `make -j4 -O check`
- [x] A unit test shows the bundle budget error names `CHUNK_BUDGETS_KB` for
      a chunk listed there and `BUNDLE_BUDGET_KB` otherwise
- [x] The fake store's open-session listing orders once and its ordering test
      passes; `BASE_PARENT` no longer appears in the routing tests (the
      `grep` gate in `check_command`)

