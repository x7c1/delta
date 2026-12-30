---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -rqF "in creation order, newest first" docs/guides/'
assignee: null
branch: task/1231-0545-list-new-and-resumed-sessions-at-the-bottom
created_at: 2026-12-30T20:44:27Z
updated_at: 2026-12-30T22:14:17Z
---

# feat(navigator): list a started or resumed session at the bottom of the open sessions

## Overview

A new session appears at the top of the navigator's list today. When the list
is collapsed, sessions are a column of small tiles told apart by position, so
every session added above shifts all the others down and the person loses
track of which tile was which. Order the open sessions by **when they were
opened** instead, with the newest at the bottom:

- A new session appears at the bottom of the open sessions, in the collapsed
  column and the expanded list alike.
- A closed session that is resumed also appears at the bottom of the open
  sessions, not back at its creation-order position (which would insert it
  between others and shift the tiles below it). The order is the time the
  session was opened (created, or resumed), not its creation time.
- When the open sessions do not fit on screen, the list scrolls so that the
  session just started or resumed is visible, in both the collapsed column
  and the expanded list.
- Closed sessions stay as they are: below the open ones, most recently
  active first.
- The order survives a server restart.

How it works today:

- Open sessions are ordered by `created_at` then `id`, descending
  (`list_sessions_by_ids` in
  `backend/crates/gateway/delta-sqlite/src/store/sessions.rs`). The fake
  store (`fake_store/sessions.rs`) and the frontend's api-mocks hold the same
  order. Ordering by when a session was opened needs that time stored: add it
  to the session row with a migration step (see the compatibility policy in
  `docs/guides/compatibility.md` and the migration ladder under
  `delta-sqlite/src/migrations/`), set it when a session is created and when
  it is resumed, and backfill existing rows (for example from `created_at`)
  so their current relative order is kept.
- Launching and failed-launch sessions are pinned to the top by
  `frontend/packages/apps/web/src/features/navigator/launchesFirst.ts`.
  Changing only the server order would make a session move from the top to
  the bottom when its launch finishes; a failed launch is a closed session in
  the server's order, so dropping the pin alone would move it too. Put both at
  the bottom of the open sessions instead, where the session will stay.
- While the pointer is over the list, `heldOrder.ts` freezes the order and
  appends a new session at the bottom of the loaded list (below the closed
  sessions too). Make it append at the bottom of the open sessions.
- The order is described in `docs/guides/api/sessions.md` and in comments in
  the places above; update every one so none still says newest first.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A store test (SQLite and fake) shows open sessions listed by the time
      they were opened, oldest first, with a resumed session after every
      session opened before it, and closed sessions after the open ones,
      most recently active first
- [x] A migration test shows a database from the previous version gaining
      the opened-at column, backfilled so its open sessions keep their
      relative order, and the schema gate's current version is bumped
- [x] Frontend tests show the existing tiles keep their positions when a
      session is launching, finishes launching, fails to launch, and when a
      closed session is resumed: the new or resumed session is placed at the
      bottom of the open sessions in each case, also while the order is held
- [x] A frontend test shows the list scrolling the started or resumed session
      into view when the open sessions do not fit, in the collapsed column and
      the expanded list
- [x] `docs/guides/api/sessions.md` describes the new order: no guide says
      live sessions are "in creation order, newest first" (the `grep` gate in
      `check_command`)
- [x] A fake-mode e2e (`e2e-fake/`) starts sessions with the list collapsed
      and shows each new tile at the bottom of the open sessions while the
      tiles already there keep their positions (the order surviving a restart
      is the stored column's, which the store tests pin)
