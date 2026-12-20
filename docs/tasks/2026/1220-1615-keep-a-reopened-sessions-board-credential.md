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
branch: task/1220-1615-keep-a-reopened-sessions-board-credential
created_at: 2026-12-20T07:15:26Z
updated_at: 2026-12-20T07:47:52Z
---

# fix(server): keep a reopened session's board credential when the previous launch's end arrives late

## Overview

Each launched Claude session gets a board credential: a token that the
board CLI presents, and a credentials file holding it
(`backend/crates/apps/delta-server/src/board_credentials.rs`). The server
withdraws it — revokes the token and removes the file — when it publishes
an event that ends the session: `publish` in
`backend/crates/apps/delta-server/src/state.rs` calls
`BoardCredentials::withdraw_if_ended`, which withdraws on `SessionClosed`,
`SessionRemoved` and `SpawnFailed` for that session id.

The withdrawal is keyed by the session id alone. A session can be closed
and resumed (reopened) under the same id, and the events that end the old
launch are emitted asynchronously (for example `SessionClosed` from
`interactor/agent_event.rs`, `lifecycle/close_if_pane_vanished.rs` and
`lifecycle/adopt_pane.rs` in `delta-usecase`, and through the async event
sink). When the person closes a session and reopens it at once, the old
launch's `SessionClosed` can be published after the resume has issued the
new launch's credential, and it then revokes the new token and deletes the
new file: the reopened agent's board commands start failing with an
authentication error.

Withdraw a credential only for the launch it was issued to:

- Give each issued credential the identity of the launch it belongs to (a
  launch identifier the server already has for the launch — such as the
  pane token of a pane-backed launch — or a new opaque one minted at issue
  time; pick what the code already carries to both the issue and the end).
- Carry that identity on the session-ending events inside the server and
  the usecase (`SessionEvent` in
  `backend/crates/domain/delta-usecase/src/ports/session_event.rs`), set
  wherever such an event is emitted for a launch. Where an event is emitted
  without a launch (a removal of the whole session, say), it withdraws
  whatever credential the session holds, as now.
- `withdraw_if_ended` withdraws only when the event's launch is the one the
  current credential was issued to (or the event names no launch). An event
  for an older launch leaves the current credential alone.

The browser's wire events (`delta-wire`'s `WireSessionEvent` and the
generated TypeScript) do not change: the launch identity is internal and is
dropped when an event is converted to the wire.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test issues a credential for a launch, issues a new one for a second
  launch of the same session, then publishes `SessionClosed` for the first
  launch, and asserts the second launch's token is still accepted and its
  credentials file still exists
- [x] A test publishes `SessionClosed` (and `SpawnFailed`) for the current
  launch and asserts its token is revoked and its file removed, as now
- [x] A test publishes `SessionRemoved` for the session and asserts the
  credential is withdrawn whatever launch it belongs to
- [x] The generated wire bindings do not change (`make gen-check`, part of
  `make check`)
- [x] `make check` passes
