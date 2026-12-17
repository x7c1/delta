---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board
perspectives: [completeness, clarity, rust-module-structure, error-type-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'cd backend && cargo fmt --all -- --check && cargo build && cargo test -p delta-server -p delta-wire -p delta-model -p board-file && cargo clippy --all-targets -- -D warnings && RUSTDOCFLAGS="-D warnings" cargo doc -p delta-server -p delta-wire -p board-file --no-deps --document-private-items && cd .. && make check-backend-file-length gen-check && test -f docs/guides/api/boards.md && grep -q boards.md docs/guides/api/README.md && grep -qi "board token" docs/guides/security.md'
assignee: null
branch: task/1217-1152-add-the-board-api-for-agents
created_at: 2026-12-17T11:52:01Z
updated_at: 2026-12-17T12:20:39Z
---

# feat(board): serve boards to agents over a board-only API

## Overview

The board is a diagram of boxes and arrows that a user and an agent both
edit, saved as a `.board.json` file in the user's repository. The model and
the file format already exist: `delta_model::board` (`Board`, `BoardOp`,
`Board::apply`, `IdMint`, `BoardError`) and the `board-file` crate (`render`,
`parse`, `read`, `write`). Nothing calls them yet.

This task adds the HTTP API an agent uses to read and change boards in its
session's working directory. A later step hands each Claude session a
credential and a CLI that calls this API, so here the credential is only
minted and checked; nothing gives it to a session yet.

### The credential: a board token per session

The agent must be able to change boards and nothing else. It must not get the
per-run bearer token: with that token it could call `/api/*` and, for
example, answer its own permission requests. So the board API has its own
credential and its own path prefix.

- Add a registry of board tokens to the server state, next to the bearer
  token and the hook secret. `mint(session_id) -> token` creates a random
  token for a session (use the same secret generator the one-time codes use)
  and replaces any earlier token of that session; `revoke(session_id)` drops
  it; `session_of(token)` looks a token up, comparing in constant time the way
  `auth_guard::constant_time_eq` does. Make `mint` and `revoke` public so the
  step that hands tokens to sessions, and this task's tests, can call them.
- Serve the API under `/board/`. Add a guard, `board_auth_guard`, layered
  with the other two in `route_binder::finish`. It covers only `/board/*`,
  requires `Authorization: Bearer <board token>`, answers `401` when the token
  is missing or unknown, and makes the session id available to the handler
  (a request extension is fine). The bearer guard must exempt `/board/*` the
  way it exempts `/hooks/*`, so a board token never opens `/api/*` and the
  per-run token never opens `/board/*`. The Origin/Host guard still covers
  `/board/*`. Update the guard ordering comment in `route_binder.rs` and the
  module docs of the guards to describe the third partition.

### What a request may touch

A board request names a board by a path relative to the session's working
directory (`Session::cwd`). The handler looks the session up by the id the
guard found; a session that no longer exists is `401`.

Every path is checked before any file is opened:

- It is relative, uses `/` separators, has no `.` or `..` component and no
  empty component, and ends in `.board.json`.
- No existing component of it, from the working directory down, is a symbolic
  link. Check with `symlink_metadata`, component by component.
- `board_file::write` already refuses a symlinked target; keep that as the
  last line, not the only one.

A path that breaks a rule is `400` with a body naming the rule.

### Endpoints

Declare each in `delta_wire::endpoint`'s table (the route binder refuses an
undeclared route), with request and response types in `delta-wire` like the
other `Wire*` types, so the TypeScript bindings are generated for them
(`make gen`, and commit the regenerated files the `gen-check` compares
against).

| Endpoint | Does |
|---|---|
| `GET /board/boards` | Lists the `.board.json` files under the working directory, each with its path and either its id and title or why it cannot be read (unsupported version, broken file). Skips hidden directories, `node_modules` and `target`, does not follow symbolic links, and stops after 10,000 directory entries so a huge tree cannot stall the server. |
| `POST /board/boards` | Creates a board: `{ "path", "title" }`. The id is minted (`b-` and a random token). Fails with `409` when the file exists, `400` when its parent directory does not. |
| `GET /board/board?path=…` | Returns the board. |
| `POST /board/board/ops?path=…` | Applies `{ "ops": [ … ] }` with `Board::apply`, writes the file, and returns the board and the `Applied` list. |

The wire form of an operation is a tagged object, one per `BoardOp`:
`{"op":"add-node","id"?,"label","note"?}`, `{"op":"set-node","id","label"?,"note"?}`
(`"note": null` clears the note; a missing `note` leaves it),
`{"op":"remove-node","id"}`, `{"op":"add-edge","from","to","label"?}`,
`{"op":"set-edge","id","label"}` (`null` clears it), `{"op":"remove-edge","id"}`.
Unknown fields are rejected.

Failures, each with a JSON body naming what went wrong (reuse the server's
existing API error shape):

- A board that does not exist is `404`.
- A file `board_file::parse` refuses is `422`, with the parse error's kind.
  For an unsupported version, include the version found, so a client can say
  the board was written by a newer delta. Such a board is never written.
- A batch `Board::apply` refuses is `422`, with the index of the failing
  operation and the rule it broke. Nothing is written.
- An I/O failure is `500`, logged with the path.

### Writes from two callers at once

Two requests may change the same board at the same time (an agent and, in a
later step, the user). Hold a lock per board file across read, apply and
write, so no change is lost. A map from the canonical path to a
`tokio::sync::Mutex` in the server state is enough.

### Random ids

Add the random `IdMint` here, in the server: a short lowercase hex token
(eight characters of a v4 UUID's hex form is enough; the model retries on a
collision). Use it for operations and for minting board ids.

### Documentation

Add `docs/guides/api/boards.md` describing the credential, the path rules and
the four endpoints, link it from `docs/guides/api/README.md`, and add the
board token to `docs/guides/security.md` where the bearer token and the hook
secret are described.

### Out of scope

Giving the token to a session (environment, files, the CLI, the skill),
watching board files for outside changes, notifying the browser, any
browser-facing `/api/*` board endpoint, comments, and layout.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Server tests show `/board/*` answering `401` without a token, with an unknown token, with the per-run bearer token, and with a revoked token; and `/api/*` answering `401` when given a board token instead of the bearer token
- [x] Server tests show a minted token reaching only its own session's working directory: two sessions with different working directories each list and read only their own boards
- [x] Server tests show each path rule answering `400`: an absolute path, a `..` component, a path not ending in `.board.json`, and a path through a symbolic link to a directory outside the working directory (the file behind the link is not created or changed)
- [x] Server tests create a board, read it back, apply a batch that adds two nodes with explicit ids and an edge between them, and find the file on disk equal to `board_file::render` of the returned board
- [x] Server tests show `404` for a missing board, `409` for creating an existing one, `422` with the failing index for a refused batch (the file unchanged), and `422` with the version found for a file with `"delta-board": 2` (the file unchanged)
- [x] A server test runs two batches against one board concurrently and finds both batches' nodes in the file afterwards
- [x] A server test shows the listing skipping `node_modules` and hidden directories and reporting an unreadable board with its reason instead of failing the whole list
- [x] The four endpoints are declared in `delta_wire::endpoint`, and the generated TypeScript bindings are up to date (`make gen-check`)
- [x] `docs/guides/api/boards.md` exists and is linked from `docs/guides/api/README.md`, and `docs/guides/security.md` mentions the board token (check: `test -f docs/guides/api/boards.md && grep -q boards.md docs/guides/api/README.md && grep -qi "board token" docs/guides/security.md`)
- [x] `cargo clippy --all-targets -- -D warnings`, rustdoc with warnings denied, and the backend file-length check pass
