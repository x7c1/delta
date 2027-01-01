---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/0101-1747-list-sessions-opened-on-an-adopted-pane-at-the-bottom
created_at: 2027-01-01T08:47:48Z
updated_at: 2027-01-01T09:08:55Z
---

# fix(sessions): list a session opened on an adopted pane at the bottom

## Overview

Delta lists open sessions in the order they were opened, the newest at the
bottom. Opening a session records when it was opened
(`SessionRecordStore::record_session_opened`, called from
`backend/crates/domain/delta-usecase/src/interactor/lifecycle/open_session.rs`).

One path that opens a session does not record it. When the server could not
ask tmux about a session's remembered pane at startup, opening that session
later adopts the pane if it is still alive
(`adopt_remembered_pane_if_alive` in
`backend/crates/domain/delta-usecase/src/interactor/lifecycle/adopt_pane.rs`).
That path never writes the opened time, so the session is not listed at the
bottom of the open sessions as a newly opened one is. Call
`record_session_opened` there, the way `open_session.rs` does, including how it
reports a failure to record.

Adopting panes at startup is different: it re-adopts sessions that were
already open before the restart, so it must not count as opening them and
must keep the current order. The doc of `record_session_opened` (in the port,
`ports/session_store/session_record_store.rs`, and its implementations) says
adoption as a whole does not count as opening. Rewrite it to tell the two
apart: adoption at startup keeps the order; adopting a remembered pane when
the user opens the session records the opening.

States to cover with tests:

- opening a session whose remembered pane is alive and adopted → its opened
  time is recorded and it lists after the sessions opened before it
- opening a session whose remembered pane is gone → unchanged from today
  (the existing path that launches or resumes)
- adopting panes at startup → no opened time is written and the order is kept
- recording the opened time fails → the open still succeeds and the failure is
  reported as `open_session.rs` reports it

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A usecase test opens a session through `adopt_remembered_pane_if_alive`
      and asserts its opened time is recorded and it lists at the bottom of the
      open sessions.
- [x] A test asserts that adopting panes at startup writes no opened time and
      keeps the order.
- [x] A test asserts that a failure to record the opened time on the adopt path
      does not fail the open.
- [x] The doc of `record_session_opened` distinguishes adoption at startup
      (not an opening) from adopting a remembered pane when the user opens the
      session (an opening).
