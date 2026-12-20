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
branch: task/1220-1545-list-boards-delta-created-in-unwalked-directories
created_at: 2026-12-20T06:45:26Z
updated_at: 2026-12-20T07:29:06Z
---

# feat(board): list the boards Delta created in directories the listing does not walk into

## Overview

The board listing (`board_listing::list` in
`backend/crates/apps/delta-server/src/board_api/board_listing.rs`, shared by
the agent's `GET /board/boards` and the browser's
`GET /api/sessions/{id}/boards` through `list_boards_in` in
`list_boards.rs`) walks the session's working directory but never descends
into hidden directories (names starting with `.`) or `SKIPPED_DIRECTORIES`.
`POST /board/boards` (`create_board.rs`) accepts any path under the working
directory, so a board the agent creates at `.tmp/plan.board.json` — a common
place for files kept out of version control — is written, but neither the
agent's `delta-board list` nor the browser's board picker ever shows it.

Remember the boards Delta created and add them to the listing:

- When `create_board` writes a board, record its path relative to the
  working directory, keyed by the working directory, in Delta's database
  (`backend/crates/gateway/delta-sqlite`): a new migration subject following
  the conventions of `migrations/board_change.rs` (STRICT table, CHECK
  constraints, ISO-8601 text times; bump `SCHEMA_VERSION`), behind a store
  port in `delta-usecase` with its fake in the usecase testing fakes, as the
  other board stores are. Recording the same path again is not an error.
- When listing, after the walk, add each recorded path of that working
  directory that the walk did not list and that is a regular board file now
  (not a symbolic link, as the walk does not follow links), read and
  reported exactly as the walk reports a board it found (id and title, or
  why it cannot be read). The combined list stays sorted by path.
- A recorded path whose file is gone (or is no longer a regular file) is
  not listed, and its record is removed in the same listing.
- `create` keeps accepting paths inside hidden directories; nothing is
  refused that is accepted now.
- The recorded boards count toward neither `MAX_LISTED_ENTRIES` nor
  `truncated`; a listing truncated by the walk still adds them.

Guard: a board the walk finds is listed once, never twice, whether or not it
is recorded. The listing's wire shape (`WireBoardListResponse`) does not
change. Boards Delta did not create inside hidden directories stay unlisted.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A server test creates a board at `.tmp/<name>.board.json` through
  `POST /board/boards` and finds it in both `GET /board/boards` and the
  browser's `GET /api/sessions/{id}/boards`, sorted among the walked boards
- [x] A server test creates a board in a walked directory and finds it
  listed exactly once
- [x] A server test creates a board in a hidden directory, deletes the file,
  and asserts the next listing leaves it out and the record is removed (a
  store-level read shows no record for that path)
- [x] A store test records a path twice without error and lists it once
- [x] `make check` passes
