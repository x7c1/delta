---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board
perspectives: [completeness, clarity, rust-module-structure, error-type-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'cd backend && cargo fmt --all -- --check && cargo build && cargo test -p delta-server -p delta-wire -p delta-usecase && cargo clippy --all-targets -- -D warnings && RUSTDOCFLAGS="-D warnings" cargo doc -p delta-server -p delta-wire --no-deps --document-private-items && cd .. && make check-backend-file-length gen-check check-frontend-build && grep -q "board_changed" docs/guides/api/boards.md'
assignee: null
branch: task/1217-1447-let-the-browser-read-boards-and-hear-changes
created_at: 2026-12-17T14:47:25Z
updated_at: 2026-12-17T15:04:55Z
---

# feat(board): let the browser read a session's boards and hear when one changes

## Overview

An agent draws boards through `/board/*` (`docs/guides/api/boards.md`). The
next step is a pane in the browser that shows a session's board beside its
conversation. This task gives that pane what it reads: two browser endpoints
under `/api/`, a revision the pane can revalidate cheaply, and an event on the
existing `/ws` stream when a board changes. The pane itself is the next task.

### How the pane learns of a change

A board changes in two ways:

- **Through the board API** — the agent (and, later, the user) writes through
  delta. Delta knows at once, so it sends an event.
- **From outside** — a branch switch, a pull, an editor. Delta does not watch
  the file system for these. The pane revalidates the board it shows (on focus,
  and every few seconds while visible) with the revision, and an unchanged
  board costs a `304` and no body.

Watching the working directory would need a new dependency and, on Linux, one
inotify watch per directory, which a large repository (`node_modules`) can
exhaust; and the only reader that needs a fresh board is the pane that shows
it. So a write through delta is pushed, and anything else is pulled by the one
pane that cares.

### Browser endpoints

Declare both in `delta_wire::endpoint` with `delta-wire` types, like the other
`/api/*` endpoints. Both take the per-run bearer token as every `/api/*` route
does, name the session in the path, and act in that session's working
directory (`Session::cwd`) with exactly the board API's path rules and errors.
Share that code with `/board/*` rather than copying it: the handlers differ
only in how they find the session.

| Endpoint | Does |
|---|---|
| `GET /api/sessions/{id}/boards` | The same listing as `GET /board/boards`. |
| `GET /api/sessions/{id}/board?path=…` | The board, as `GET /board/board` returns it, with an `ETag` header holding its revision. A request whose `If-None-Match` equals the current revision is answered `304` with no body. |

- The revision is a hash of the file's bytes (any stable hex digest is
  fine), so it changes exactly when the file does, whoever wrote it. Return it
  in the JSON body too (`revision`), and add it to `GET /board/board` and to
  the `POST /board/board/ops` response, so every reader can tell versions
  apart.
- An unknown session is `404`, as the other `/api/sessions/{id}/…` routes
  answer.
- No browser write endpoint yet: the user edits in a later stage.

### The `board_changed` event

Add `SessionEvent::BoardChanged { session_id, path, revision }` in
`delta-usecase` and its wire twin `board_changed` in `WireSessionEvent`
(`session_event/`), with the regenerated TypeScript.

- Emit it after every successful write through `/board/*` (`POST /board/boards`
  and `POST /board/board/ops`), after the file is written and the lock is
  released, for the session whose token made the request. `path` is relative
  to that session's working directory, as the request named it.
- A failed or refused request emits nothing.
- Other sessions that share the working directory are not told; their panes
  catch up through revalidation.

### Frontend bindings

Re-export the generated board types (`Board*`, `CreateBoardRequest`, the new
response types) from `@delta/wire-gen`'s index
(`frontend/packages/gateway/wire-gen/src/index.ts`), so the pane can import
them. Nothing in the frontend uses them yet beyond the build.

### Documentation

In `docs/guides/api/boards.md`, add the two browser endpoints, the revision
and `ETag`/`If-None-Match`, and the `board_changed` event (with why external
changes are revalidated rather than watched). Add the event to wherever the
`/ws` events are listed.

### Out of scope

The pane, layout and its storage, browser writes, comments, and watching the
file system.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Server tests read a session's board list and a board through `/api/sessions/{id}/…` with the bearer token, and show `401` with a board token instead, `404` for an unknown session, and `400` for a path that breaks a rule
- [x] A server test shows `GET /api/sessions/{id}/board` returning an `ETag` equal to the body's `revision`, `304` with no body for a matching `If-None-Match`, and `200` with a new revision after the file changes on disk
- [x] Server tests show `board_changed` on the event stream after `POST /board/boards` and after `POST /board/board/ops`, carrying the session id, the path and the new revision, and no event after a refused batch
- [x] `GET /board/board` and the `POST /board/board/ops` response carry `revision`
- [x] The new endpoints are declared in `delta_wire::endpoint`, the bindings are up to date (`make gen-check`), and `@delta/wire-gen` exports the board types (`make check-frontend-build` passes)
- [x] `docs/guides/api/boards.md` describes the browser endpoints and the event (check: `grep -q "board_changed" docs/guides/api/boards.md`)
- [x] `cargo clippy --all-targets -- -D warnings`, rustdoc with warnings denied, and the backend file-length check pass
