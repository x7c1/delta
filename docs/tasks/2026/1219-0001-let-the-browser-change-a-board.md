---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-edit
perspectives: [completeness, clarity, rust-module-structure, error-type-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-backend-fmt check-backend-build check-backend-test check-backend-clippy check-backend-doc check-backend-file-length check-gen check-frontend-typecheck check-frontend-test check-frontend-lint && grep -q "POST /api/sessions/{id}/board/ops" docs/guides/api/boards.md && grep -q "author" docs/guides/api/boards.md'
assignee: null
branch: task/1219-0001-let-the-browser-change-a-board
created_at: 2026-12-18T15:10:00Z
updated_at: 2026-12-18T15:39:51Z
---

# feat(board): let the browser change a session's board

## Overview

A person can so far only look at a board: the browser reads a session's
boards through `GET /api/sessions/{id}/boards` and
`GET /api/sessions/{id}/board?path=…`
(`backend/crates/apps/delta-server/src/board_api/get_session_board.rs`,
`list_session_boards.rs`), while only an agent changes one, through
`POST /board/board/ops?path=…` behind its board token (`apply_board_ops.rs`).
The board pane is about to let a person add, connect, rename and remove nodes
and edges, so the browser needs the same change endpoint, and the pane needs
to tell its own changes from an agent's: an agent's change is marked in the
accent colour, a person's own change must not be.

This task adds the browser's change endpoint and says on every
`board_changed` event who made the change. It adds no editing UI; the pane
keeps showing boards as it does now.

## Specification

- Add `POST /api/sessions/{id}/board/ops?path=…`, behind the per-run bearer
  token like the other browser board endpoints, naming the session in the
  path. It takes the same body (`WireBoardOpsRequest`) and answers the same
  shape (`WireBoardOpsResponse`) as `POST /board/board/ops`, with the same
  path rules, the same `404`/`409`/`422` refusals, the same atomic batch, and
  the same board-file lock. Share the read-apply-write code between the two
  handlers rather than copying it; only how the session and its working
  directory are found differs (board token vs. path id, as the two reads
  already do).
- The board token still opens no `/api/*` route and the bearer token no
  `/board/*` route; the new route is covered by the existing guards. Add it to
  the endpoint registry so the generated client (`@delta/wire-gen`) and the
  generated route list stay in step (`make gen`).
- Every `board_changed` event carries who changed the board: `author` is
  `agent` for a change through `/board/*` and `person` for a change through
  `/api/*` (`SessionEvent::BoardChanged` in `delta-usecase`, its wire form in
  `delta-wire`). A board created through `POST /board/boards` is an agent's
  change too.
- Add the browser call to the frontend API client
  (`frontend/packages/gateway/api-client/src/board-queries.ts` or beside it):
  a mutation that posts the ops for a session's board and, on success, puts
  the answered board and revision into the cached board query so the pane
  shows the new version without waiting for the event. Nothing in the pane
  calls it yet. Thread the event's `author` through to wherever the frontend
  decodes `board_changed`, without changing how the pane reacts to it.
- Docs: `docs/guides/api/boards.md` — the new endpoint under "Browser
  endpoints" (the Overview's "read-only" wording changes accordingly), and the
  `author` field under "The `board_changed` event". Keep
  `docs/guides/api/README.md`'s one-line description of boards.md accurate.

Out of scope: recording the operations (a later change), and any pane
editing UI.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Server tests: a batch posted to `POST /api/sessions/{id}/board/ops`
      with the bearer token changes the board file and answers the board,
      what each operation did and the revision written
- [x] Server tests: the endpoint refuses a board token (`401`), an unknown
      session, a path outside the working directory, a missing board, and a
      refused operation (`422` with its index, file unchanged), as
      `POST /board/board/ops` does
- [x] Server tests: a change through `/api/*` is announced as `board_changed`
      with `author: person`; a change and a create through `/board/*` with
      `author: agent`; a refused batch announces nothing
- [x] Wire tests: the `board_changed` event's JSON carries `author`
- [x] Frontend tests: the API client's mutation posts the ops to the session's
      board and puts the answered board and revision into the cached query
- [x] `docs/guides/api/boards.md` documents the endpoint and the `author`
      field (greps appended to the check command)
