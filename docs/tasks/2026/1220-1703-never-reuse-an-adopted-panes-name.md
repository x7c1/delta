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
branch: task/1220-1703-never-reuse-an-adopted-panes-name
created_at: 2026-12-20T08:03:57Z
updated_at: 2026-12-20T08:33:04Z
---

# fix(server): never hand an adopted pane's name to a new launch in the same run

## Overview

Every Claude launch gets a pane token, the name of its tmux session, from
`PaneTokenMinter` (`backend/crates/domain/delta-usecase/src/pane_token_minter.rs`):
`delta-<n>` from a counter that starts at `delta-1` on every server start.
`mint_free` skips a name only while a tmux session by that name is alive.
After a restart, a pane that survived is adopted under its old name
(`PaneToken::adopted` in `pane_token.rs`, used in
`interactor/lifecycle/adopt_pane.rs`), and the counter is not told about it.

So a name can be reused within one run. Suppose the previous run left
`delta-1` (session B) and `delta-2` (session A) alive and both are adopted.
If the person closes A, `delta-2` is killed. If they reopen A at once,
`mint_free` skips the live `delta-1` and hands the now-free `delta-2` to the
new launch. The board credential is withdrawn per launch, identified by the
pane token, so the old launch's late `SessionClosed` naming `delta-2` then
matches the new launch and revokes its credential. That is the failure the
per-launch withdrawal exists to prevent.

Never mint a name that this run has already used for an adopted pane:

- Give the minter a way to reserve an adopted token. For a `delta-<n>` name
  this means advancing the counter past `n`, for example with
  `fetch_max(n + 1)`. A name of another form is ignored, since the minter
  never produces one.
- Reserve every remembered pane's token when it is adopted, including the
  paths that end the session at once (a moved port, say).
- Update the doc comments of `PaneTokenMinter`, `mint_free` and
  `PaneToken::adopted` to say that a name is not reused within one run,
  whether it was minted or adopted.

Guard: names minted within one run keep coming from the counter in order, and
`mint_free` still skips names whose tmux session is alive.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A minter test reserves an adopted `delta-5` and asserts the next minted
  token is `delta-6` or later. A reserved name of another form leaves the
  counter unchanged.
- [x] A lifecycle test adopts remembered panes `delta-1` and `delta-2`,
  closes the session on `delta-2`, launches a fresh one, and asserts the new
  launch's token is neither `delta-1` nor `delta-2`
- [x] `make check` passes
