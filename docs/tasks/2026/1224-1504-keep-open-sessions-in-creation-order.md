---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check && ! grep -rqE "ORDER BY recency DESC, created_at DESC, id DESC\"$" backend/crates/gateway/delta-sqlite/src/store/'
assignee: null
branch: task/1224-1504-keep-open-sessions-in-creation-order
created_at: 2026-12-24T06:04:03Z
updated_at: 2026-12-24T07:05:50Z
---

# feat(sessions): keep open sessions in creation order as conversations advance

## Overview

The session list puts open sessions first and closed ones after, and orders
each group by the most recent activity (`COALESCE(last_activity_at,
created_at)`, newest first). When agents are working in several sessions at
once, the top of the open group keeps reshuffling. On the collapsed session
rail each tile shows only an initial, so a reshuffle makes it impossible to
tell which tile is which session.

Change the order of the **open** group only:

- Keep the split: open sessions (including ones still launching) first,
  closed sessions after.
- Closed sessions stay ordered by most recent activity, newest first, exactly
  as now, including the keyset cursor of the paged closed stream.
- Open sessions are ordered by the session's creation time, newest first;
  ties break on id descending (`ORDER BY created_at DESC, id DESC`).
  `created_at` does not change on new messages or on resume, survives a
  server restart, and needs no new column or migration. A closed session that
  is resumed therefore lands at its creation-time position among the open
  ones, not at the top.
- The server keeps deciding the order; the web app does not re-sort.
- The two places that currently take "the head of the list" as "the most
  recently active open session" must keep selecting by activity, since the
  head is no longer that:
  - `pickInitialFocus` in
    `frontend/packages/apps/web/src/features/workspace/WorkspaceScreen.tsx`
    (the session focused on load)
  - `firstOtherSessionId` in
    `frontend/packages/gateway/api-client/src/cache.ts` (the session moved to
    after the focused one is deleted)

  Both should pick, among the open sessions, the one with the latest
  `last_activity_at` (falling back to `created_at` when it is null); when no
  open session remains, fall back to the head of the closed sessions as now.
  Make sure `firstOtherSessionId` still excludes the deleted session.
- Keep `launchesFirst.ts` (pins launching / failed-launch cards to the top)
  and `heldOrder.ts` (holds the order while the pointer is over the list):
  opening and closing sessions still moves rows.

Places to change:

- `backend/crates/gateway/delta-sqlite/src/store/sessions.rs`,
  `list_sessions_by_ids` — the open-group query. Change its `ORDER BY` to
  `created_at DESC, id DESC` and rewrite the comment above it, which
  currently says it shares `list_sessions_page`'s ordering key.
  `list_sessions_page` and its cursor stay unchanged.
- `backend/crates/domain/delta-usecase/src/interactor/testing/fake_store/sessions.rs`,
  `list_sessions_by_ids` — make the fake order the same way.
- `frontend/packages/testing/api-mocks/src/sessionHandlers.ts` — make the
  mock order the same way.
- The two head-of-list consumers above.
- Docs and comments that describe the order: `docs/guides/api/sessions.md`,
  `list_sessions_page.rs`, `session_page.rs`, `session_record_store.rs`,
  `migrations/session.rs`, `NavigatorPane.tsx`, `heldOrder.ts`,
  `launchesFirst.ts`, `WorkspaceScreen.tsx`, `applySessionEvent.ts`, and any
  other hit for `recency` / `open-first` that describes the open group's
  order. Wording that describes the closed stream's recency order stays.
- If `applySessionEvent.ts` (or another cache updater) moves an open session
  to the top of the cached list on activity, stop doing that for open
  sessions so the client-side cache matches the server's order between
  refetches.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] SQLite store test: with two or more open sessions, adding activity to
      the older one does not change the order returned for the open group;
      it stays `created_at DESC, id DESC`.
- [x] Usecase-level test (fake store): the session list's open head is in
      creation order, newest first, regardless of activity.
- [x] Closed sessions are still listed by most recent activity, newest
      first, and paging across them has no gaps or duplicates (existing tests
      keep passing; add one if none covers it).
- [x] Closing a session moves it into the closed stream at its activity
      position; resuming it returns it to its creation-time position among the
      open sessions (covered by a test at the store or usecase level).
- [x] `pickInitialFocus` and `firstOtherSessionId` select the open session
      with the latest activity (falling back to `created_at`), not the list
      head, and fall back to the first closed session when none is open; unit
      tests cover both, including the excluded id for `firstOtherSessionId`.
- [x] The open-group query in `delta-sqlite` no longer orders by `recency`
      (gate appended to `check_command`).
