# End-to-end UI tests

## Overview

Two headless Playwright suites drive the real browser DOM, cheapest first:
**mock mode** (`make e2e`) runs the UI against MSW mocks with no backend at
all, and **fake mode** (`make e2e-fake`) runs the real backend end to end with
scripted stand-ins for the agent CLIs (`claude` and `codex`). Contract
monitoring against the real agent CLIs is a third lane, documented in
[canary.md](canary.md). Day-to-day build and run commands are in
[README.md](README.md).

## Mock mode (`make e2e`)

A headless Playwright suite drives the real browser DOM against mock mode and
asserts functional, structural behavior (message send, branch drill-in, the
pending/running indicator lifecycle, layout restore after reload, terminal
resize). It lives in `@delta/web` (`packages/apps/web/e2e/`), separate from the
vitest unit tests.

Install the browser once — on Debian/Ubuntu `scripts/setup-system.sh` does it
(see [Prerequisites by platform](README.md#prerequisites-by-platform));
elsewhere:

```bash
pnpm --filter @delta/web exec playwright install --with-deps chromium
```

Build the workspace libraries (`make build`, since the dev server resolves them
from built output), then run the suite with `make e2e` — Playwright starts the
mock-mode dev server itself.

The suite puts the fake event source under manual control (no auto-replay) and
feeds events explicitly, so every run is fast and deterministic.

The board specs open the board pane through `openBoard`, and wait with
`waitForBoard` wherever else a board is drawn for the first time (after a
reload, on switching to a tab not shown yet, or when a link opens the pane),
both in `packages/apps/web/e2e/support/board.ts`. The
board's first render loads the pane's lazy chunk, which the dev server
transforms on first request, and lays the board out with ELK, so it takes
seconds longer on a loaded machine (about 6.4 s under `make -j4 check` beside a
Rust build, against 1.8 s idle). `waitForBoard` waits for that one state with an
allowance sized to the work, so a spec does not race the default 5-second
assertion timeout, and adds that allowance to the test's own time limit, which
would otherwise cut the wait short. `waitForBoardNotice`, beside it, gives the
same allowance to a wait for the pane's notice that its board could not be
displayed, which also appears only once the lazy chunk has loaded, or failed
to load. The fake-mode suite imports the module too, for the specs that open
the pane.
Everything else keeps the suite's timeouts.

A board spec that reads or measures the drawing after something moves its view
(a fit, a zoom step, a reveal beside the comment drawer) first waits with
`waitForStillView`, from the same module. `BoardView` shows
`data-view-moving="true"` from when the pane asks React Flow for such a move
until the move has ended and been drawn. Some calls return before the page
has acted on them — `page.mouse.wheel`, and a resize of the page, which React
Flow learns of frames later: after those, first wait for the move to have
started, or `waitForStillView` returns at once. `aria-busy` likewise stays `true`
until the first view (the fit, or the view kept from an earlier visit) is in
place, so `waitForBoard` covers the first fit.

`make e2e` runs isolated: it pins a dedicated mock-server port (`E2E_PORT=5199`)
so it cannot collide with a dev server on the default 5173, and the suite starts
its own mock-mode build every run (it never reuses an already-running server).
That last part matters — a live `make dev` server (real backend, tmux +
`claude`) is indistinguishable from the suite's own mock build at the port, so
adopting it would drive that **live session, sending real prompts to your real
`claude`**. Hence the suite never reuses by default.

For fast iteration you can reuse an already-running mock server (e.g. `make
mock`) instead of spawning a fresh one per run: set `E2E_REUSE=1` and point the
suite at that server's port — only ever a mock server, never `make dev`:

```bash
E2E_REUSE=1 E2E_PORT=5173 make e2e
```

## Fake mode (`make e2e-fake`)

A second Playwright suite (`packages/apps/web/e2e-fake/`) drives the real
backend instead of mocks: a live `delta-server` on a temp database, real tmux
panes, real hooks, the real transcript tail, and the real WebSocket/PTY
channels. The only scripted part is the agent the server spawns: the
`fake-claude` binary (`backend/crates/apps/fake-claude`), a stand-in that
accepts `claude`'s CLI flags, fires the same HTTP hooks, and writes the same
transcript JSONL — but follows a deterministic scenario script instead of a
model. This is the suite that proves the full loop
(REST → spawn → tmux → hooks → transcript → tail → WS) end to end.

The adapter (terminal-less) path has its own stand-in: `fake-codex`
(`backend/crates/apps/fake-codex`), spawned as the session's `codex` binary,
speaking the real `codex app-server` JSON-RPC over stdio. A spec starts a session
on it with `startNewCodexSession` (the helper picks the provider in the
new-session form). It covers behavior a pane-backed provider cannot even
produce — notably several tool approvals outstanding at once, since Claude's
permission hook blocks its CLI until each dialog is answered.

Run it with:

```bash
make e2e-fake
```

Ownership is split. `scripts/e2e-fake.sh` is a thin wrapper: it only builds
the binaries (`delta-server`, `fake-claude`, `fake-codex`) and invokes the Playwright
suite. The **server lifecycle is owned by a worker-scoped Playwright fixture**
(`packages/apps/web/e2e-fake/support/server.ts`), which runs in the worker
process and holds the child-process handle — which is what makes the
server-restart coverage possible (kill the server, relaunch it against the
same database and tmux socket) and means a worker crash reboots the server.
The fixture owns the per-run temp database and tmux socket
(`delta-e2e-fake-<pid>`, killed on teardown), Delta's home (`DELTA_HOME`, set
to `home/` in the run directory, so a session's clones and worktrees never
reach the developer's `~/.delta`), the scripted-claude and
scripted-codex wrappers, a shortened launch watchdog
(`DELTA_LAUNCH_DEADLINE_MS`), the dedicated backend
port (7899), and the `/health` readiness poll — and the Vite dev server (port
5198) proxied to that backend. Neither server is ever adopted: a port still
held by another process (a concurrent run, or one a killed run left behind)
fails the boot with that process named. Both are checked around every spec:
one found down before a spec is restarted, and one that went down during a
spec fails that spec rather than every spec after it. A spec that needs a different
server-wide setting (e.g. a shortened echo watchdog, `DELTA_ECHO_DEADLINE_MS`)
passes it to `restart(env)` for its own server generation, and restores the
shared configuration with a bare `restart()` in an `afterEach`. A restart
keeps the fake Claude panes earlier specs left running, and the relaunched
server re-adopts them, so they stay listed as open: scope a status assertion to
the spec's own card (`focusedSessionNode`) rather than counting across the
navigator. They also fill the windowed list ahead of any closed card, which
may then be unmounted until scrolled to. A session the page itself starts is
listed below them, and the navigator scrolls its card into view as it
starts; a launch that fails stays there. Teardown
kills both servers and the per-run tmux server but keeps the run's temp dir; the
cleanup happens at the start of the next run (see "Test-run residue" below).
Diagnostics are preserved under `packages/apps/web/test-results/e2e-fake/`,
all uploaded by CI on failure: each *boot* of the server gets its own
`boot-<N>/` directory, holding one log file per server generation
(`server.log`, `server.2.log`, … across restarts; `vite.log`, `vite.2.log`,
… for the dev server) plus the fake transcripts
copied out on teardown. A run normally boots once (`boot-1/`), but Playwright
starts a fresh worker after a failed test and the fixture reboots — landing in
`boot-2/` rather than overwriting the logs that cover the failure. The artifact
dir is emptied once per run instead, by the suite's `globalSetup`
(`packages/apps/web/e2e-fake/support/globalSetup.ts`), so a previous run's logs
never masquerade as this one's. Nothing the e2e-fake run touches collides with
`make dev` or the mock suite. It needs tmux, the Playwright chromium browser
(see above), and built workspace libraries (`make build`).

**Test-run residue.** Every harness that boots a real tmux leaves something
behind: a run directory (the server's data directory, with its database) and a
tmux socket file, which `tmux kill-server` does not remove. One script,
`scripts/sweep-test-residue.sh <context>`, cleans it up at the **start** of each
run, once per invocation — for this lane from `globalSetup.ts`, never from the
per-worker fixture. Its contexts are `e2e-fake` (sockets `delta-e2e-fake-<pid>`,
run directories `$TMPDIR/delta-e2e-fake.*`), `e2e-real` (the real-claude
smoke, `delta-e2e-real-*` / `delta-e2e-real.*`), and the socket-only
`fake-test` and `canary` (the Rust `full_loop` test and the real-claude
canaries, whose directories are cleaned on drop). A run whose owner is alive —
the pid ending the socket name, or the `owner.pid` the harness writes into its
run directory — is never touched. For dead runs the sweep kills the tmux
server and unlinks its socket, **keeps the newest run directory** as evidence
and removes the older ones; a directory without `owner.pid` counts as dead.
So after a run, its directory (database, `server.log` for the smoke) stays in
`$TMPDIR` for inspection until a newer run of the same context has finished
and the one after it starts. In e2e-fake every boot of the server (`boot-<N>/`
above) gets its own run directory, so after a run in which a failed test made
the fixture reboot, the next run keeps only the last boot's directory and
removes the earlier ones. Only those prefixes are ever matched: the
production and dev sockets (`io.github.x7c1.delta*`) and a developer's live
server are never candidates. `make check` runs the script's own test
(`make sweep-test-residue-test`).

**Writing a scenario.** Scenarios are JSON files in
`packages/apps/web/e2e-fake/scenarios/`, executed step by step by the fake:
`await_prompt`, `reply`, `tool_use`, `permission_request`, `tool_result`,
`stop`, `await_interrupt`, `await_answer`, `enqueue_prompt`,
`dequeue_prompt`, `delay`, `hang`, plus `session_start` timing (`immediate` / `skip` / `{ "delay_ms": N }`), an
optional `loop`, and an optional `wrap_pastes` that wraps a long pasted prompt
in Claude Code's `<pasted_content>` block. The full vocabulary is documented in
the fake's `scenario` module (`backend/crates/apps/fake-claude/src/scenario/mod.rs`).
When the fake has to wait for keys the spec sends to the pane, use an
`await_*` step, not a `delay`: a scenario whose question the spec answers
writes the `tool_result` after `await_answer`, which waits for the keys of the
answer to reach the pane, so the card cannot clear before the spec's clicks
land.
A spec selects its scenario through the **first word of the first prompt it
sends**: sending `"first-send hold then answer"` makes the spawned fake load
`scenarios/first-send.json`. Keep specs structural — assert presence, absence,
and ordering of UI elements, never scripted reply text.

`fake-codex` scenarios live in the same directory but are selected differently:
the fake reads ONE file, named by `FAKE_CODEX_SCENARIO` at process start, so the
server fixture pins a single Codex scenario for the whole run
(`scenarios/codex-parallel-approvals.json`) and every Codex session plays it. Its
step vocabulary (including `await_approvals`, which suspends a turn until every
emitted approval has been answered) is documented in
`backend/crates/apps/fake-codex/src/scenario/mod.rs`.

Both fakes also back backend-only integration tests (part of `cargo test`) that
prove the same loops without a browser:
`backend/crates/apps/fake-claude/tests/full_loop.rs`, which skips where tmux is
missing, and `backend/crates/apps/fake-codex/tests/full_loop/`, where the
adapter path's turn controls — the parallel approval fan-out included — are
pinned.
