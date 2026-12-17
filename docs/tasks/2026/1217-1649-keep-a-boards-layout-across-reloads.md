---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board
perspectives: [completeness, clarity, rust-module-structure, error-type-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'cd backend && cargo fmt --all -- --check && cargo build && cargo test -p delta-sqlite -p delta-usecase -p delta-server -p delta-wire && cargo clippy --all-targets -- -D warnings && RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --document-private-items && cd .. && make check-backend-file-length gen-check check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint && grep -q "/layout" docs/guides/api/boards.md'
assignee: null
branch: task/1217-1649-keep-a-boards-layout-across-reloads
created_at: 2026-12-17T16:49:23Z
updated_at: 2026-12-17T17:12:23Z
---

# feat(board): keep a board's layout across reloads

## Overview

The board pane (`frontend/packages/apps/web/src/features/board/`) lays a
board out with `layout(board, sizes, previous)` and keeps the previous layout
in memory, so an update moves few nodes. A reload, a second browser, or the
desktop app starting again loses that memory: the board is laid out afresh and
the reader's picture changes although the board did not.

This task keeps the last layout of each board in delta's database and gives it
back to the pane, so the picture survives a reload. The board file stays free
of positions: the layout is delta's, not the repository's. Reproducing the same
picture on another machine is not a goal.

## Specification

### What is kept

- One row per board, keyed by the board's own id (`Board::id`, the `BoardId`
  in the file). The id survives a rename and a branch switch, so the layout
  follows the board, and every session and worktree showing the same board
  shares it.
- The row holds what the pane saved, opaque to the server:
  - `engine` — a short string naming the layout that produced it (the pane
    sends a constant such as `"elk-layered/1"`); the server stores it and
    returns it, and never interprets it;
  - `layout` — the layout as JSON, stored as given; the server checks only that
    it is a JSON object and at most 256 KiB;
  - `updated_at`.
- A new `board_layout` table through the existing migration steps in
  `delta-sqlite` (`src/migrations/`), with a store in `src/store/`, following
  how `prompt_template` is laid out. It is not tied to a session: no foreign
  key, never cascaded.

Keeping the layout opaque keeps the layout replaceable: a new layout uses a new
`engine` value and ignores saved layouts it does not recognise.

### Endpoints

Declare both in `delta_wire::endpoint` with `delta-wire` types, under the
per-run bearer token like every other `/api/*` route.

| Endpoint | Does |
|---|---|
| `GET /api/boards/{board_id}/layout` | `200` with `{engine, layout, updated_at}`, or `404` when none is kept. |
| `PUT /api/boards/{board_id}/layout` | Body `{engine, layout}`. Replaces the kept layout and answers `204`. |

- `board_id` is validated as `BoardId` validates it; an invalid one is `400`.
- A body that is not an object, or over the limit, is `400` (`413` for size if
  the existing API answers size that way), with the error body the other
  `/api/*` routes use.
- The server does not check that a board with that id exists anywhere: the
  pane only saves the layout of a board it has just read.
- Last write wins. Two panes showing the same board both save; the later one is
  kept.

### The pane

- When a board is first shown in this page and no layout for it is held in
  memory, fetch the kept layout. Use it as `previous` when its `engine` matches
  the pane's layout and its JSON has the shape `layout.ts` expects (check it;
  ignore it otherwise). A `404`, a different engine, a malformed layout or a
  failed request means laying out from scratch, as now; none of them shows an
  error.
- After a layout run that changed the picture, save it with `PUT`, debounced
  (about one second) so a burst of updates saves once. A failed save is logged
  to the console and otherwise ignored: the pane keeps working from memory.
- Save what `previous` needs for the next run and nothing the next run would
  recompute; keep the saved shape defined in `layout.ts` (the only module that
  knows positions), with the engine constant beside it.
- The in-memory layout stays the first source within a page: the fetch happens
  only when memory has nothing for that board.
- Do not wait for the fetch longer than needed to show the board: if the kept
  layout has not arrived within about 300 ms, lay out from scratch and drop the
  late answer.

### Docs

- `docs/guides/api/boards.md`: the two endpoints, the opaque body, the limit,
  last-write-wins.
- `docs/guides/boards.md`: the pane remembers each board's layout across
  reloads, on this delta; another machine lays the board out afresh.
- The data-directory or database description, wherever the tables are listed.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A migration creates `board_layout`; store tests put, replace and get a
      layout by board id, and get nothing for an unknown id
- [x] Server tests: `PUT` then `GET` returns the saved `engine` and `layout`; a
      second `PUT` replaces it; `GET` of an unknown id is `404`; an invalid
      board id, a non-object layout and an oversized body are refused; both
      routes refuse a missing or wrong bearer token
- [x] The endpoints are declared in `delta_wire::endpoint` and the bindings are
      up to date (`make gen-check`)
- [x] Frontend tests: a kept layout with the pane's engine is used as
      `previous` on first show (no node moves when the board is unchanged); a
      `404`, a different engine, a malformed layout and a slow answer each fall
      back to a fresh layout without an error; a layout change is saved once
      after a burst of updates
- [x] `docs/guides/api/boards.md` documents the layout endpoints

## Notes

- Read first: `backend/crates/gateway/delta-sqlite/src/migrations/` and
  `src/store/prompt_templates.rs` (a session-independent table), the board API
  in `backend/crates/apps/delta-server/src/board_api/`, `BoardId` in
  `backend/crates/domain/delta-model/src/board/board_id.rs`, and the pane's
  `layout.ts`, `useBoardLayout.ts` and `useSessionBoard.ts`.
- Rows for boards whose files are gone are left; they are small. Pruning them
  is not part of this task.
