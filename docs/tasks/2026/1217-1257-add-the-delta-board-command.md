---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board
perspectives: [completeness, clarity, rust-module-structure, error-type-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'cd backend && cargo fmt --all -- --check && cargo build && cargo test -p board-client -p delta-server -p delta-wire && cargo clippy --all-targets -- -D warnings && RUSTDOCFLAGS="-D warnings" cargo doc -p board-client -p delta-server --no-deps --document-private-items && cd .. && make check-backend-file-length gen-check check-desktop-build && backend/target/debug/delta-desktop board help >/dev/null && test -f docs/guides/board-cli.md && grep -q board-cli.md docs/guides/api/boards.md'
assignee: null
branch: task/1217-1257-add-the-delta-board-command
created_at: 2026-12-17T12:57:07Z
updated_at: 2026-12-17T13:38:23Z
---

# feat(board): add the delta-board command an agent draws with

## Overview

An agent reads and changes boards through the board API (`/board/*`,
`docs/guides/api/boards.md`) with a board token minted for its session. This
task adds the command the agent runs to do that: `delta-server board …`,
which a later step installs into each Claude session as `delta-board` (a
wrapper on the session's `PATH` that executes it), together with a skill that
teaches the agent the command. That later step also writes each session's
credentials file and sets the variable that points at it. Here the command is
built and tested against a running server; nothing hands it to a session yet.

The command is part of the server binary, not a shell script around `curl`,
because the agent passes free text (labels, notes) that must become JSON, and
a script would need `jq` or another interpreter that a user's machine may not
have. Like `delta-server open-url` (`open_url.rs`), it speaks plain HTTP/1.1
to the server on the loopback interface, so it needs no HTTP client library.

### Where it lives

Add a library crate, `backend/crates/gateway/board-client`, that holds the
whole command: argument parsing, the credentials file, the HTTP exchange, and
the output. Its entry point takes the arguments, the environment lookup, stdin
and the output streams, and returns the exit code, so tests can drive it
without a process. `delta-server`'s `main` dispatches `board` to it the way it
dispatches `open-url`, and `delta-desktop`'s `main` does the same before it
reads its secrets or starts Tauri (the desktop app runs the server in its own
process, so in a desktop install the desktop binary is the one the wrapper
executes). Add `board` to both usage texts. Reuse `delta-wire`'s `board_api`
types for the request and response bodies rather than defining them again.

### The credentials file

The command reads the path of a credentials file from the environment
variable `DELTA_BOARD_CREDENTIALS`. The file is JSON:

```json
{"url": "http://127.0.0.1:7878", "token": "…", "workdir": "/home/me/repo"}
```

`url` is the server's origin, `token` the session's board token, and
`workdir` the session's working directory. Define this shape in
`board-client` as a public type with a public render function, so the server
step that writes the file uses the same definition. The command refuses to
run when the file is not owner-only on Unix (any group or other permission
bit set), so a token another user could read is never used. When the variable
is unset or the file is missing, say that the command runs only inside a
delta session, and exit 1.

### Board arguments

A `<board>` argument is a path to a `.board.json` file, as the agent sees it:
relative to the command's current directory, or absolute. The command resolves
it against the current directory, removes `.` components and resolves `..`
lexically (without touching the filesystem), and sends the server the path
relative to `workdir`. A path outside `workdir` is refused before any request,
with a message naming `workdir`. The server still applies all of its own path
rules.

### Commands

```text
delta-board list
delta-board create <board> --title <text>
delta-board show <board> [<node-id>]
delta-board add-node <board> --label <text> [--id <id>] [--note <text>]
delta-board set-node <board> <node-id> [--label <text>] [--note <text> | --no-note]
delta-board rm-node <board> <node-id>
delta-board add-edge <board> --from <id> --to <id> [--label <text>]
delta-board set-edge <board> <edge-id> (--label <text> | --no-label)
delta-board rm-edge <board> <edge-id>
delta-board apply <board>
delta-board help
```

- Each single-operation command sends a batch of one operation to
  `POST /board/board/ops`.
- `apply` reads the batch from stdin, in the same form the API takes
  (`{"ops": [ … ]}`), and sends it as one request, so many changes cost one
  call.
- No command takes or prints a position: the layout is not the agent's.
- `set-node` with neither `--label` nor a note option, and `--note` given
  together with `--no-note`, are usage errors.

### Output

The output is read by an agent, so it is plain text with every id visible,
stable in order (the board's own order), and free of decoration.

- `list` prints one line per board: its path relative to the current
  directory, its id and title, or why it cannot be read.
- `show <board>` prints the title and id, then the nodes (`<id>  <label>`,
  the note on an indented line below when there is one), then the edges
  (`<id>  <from> -> <to>  <label>`, using node ids).
- `show <board> <node-id>` prints that node with its note, then each edge
  that touches it with the label of the node at its other end.
- A change prints one line per applied operation, naming the id it gave or
  changed (`added node n-1a2b3c4d`, `removed edge e-…`), so the agent learns
  the ids delta minted.
- `help` and `--help` print the command list with one line each.

### Errors and exit codes

- `0` on success; `2` for a usage error (unknown command, missing or
  conflicting option), with the usage line of that command on stderr.
- `1` for everything else, with one line on stderr: the credentials problem,
  a path outside `workdir`, a server that cannot be reached, or the server's
  error (its `error` text, and for a refused batch the index of the failing
  operation). A `401` says the session's credential is no longer valid.
- Give the command's error a type of its own in `board-client`, with variants
  that keep their causes, as the other crates do.

### Documentation

Add `docs/guides/board-cli.md`: what the command is for, the credentials
file and its variable, path resolution, each command with an example, the
output, and the exit codes. Link it from `docs/guides/api/boards.md`.

### Out of scope

Writing the credentials file, the `delta-board` wrapper, the skill, the
`--plugin-dir` launch argument, permissions, and revoking tokens: the next
step does those. Comments, `changes`, and browser-facing endpoints.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Unit tests in `board-client` cover argument parsing for every command, including the usage errors listed above and `--note` with `--no-note`
- [x] Unit tests cover board path resolution: a relative path, an absolute path inside `workdir`, a path with `..` that stays inside, and a path that leaves `workdir` (refused, no request made)
- [x] Unit tests cover the credentials file: unset variable, missing file, a file readable by group or other (refused on Unix), and a valid file
- [x] A server test starts the server, mints a board token, writes a credentials file, and runs the command's entry point to create a board, add two nodes with explicit ids and an edge between them with `apply`, rename a node with `set-node`, and `show` the board, checking the printed text and the file on disk
- [x] A server test shows the command exiting 1 with the server's message for a refused batch (naming the failing index) and for a revoked token
- [x] `delta-server board help` exits 0 and prints the command list, and an unknown subcommand exits 2
- [x] The desktop binary dispatches `board` before it starts the app: `make check-desktop-build` passes and `backend/target/debug/delta-desktop board help` exits 0
- [x] `docs/guides/board-cli.md` exists and is linked from `docs/guides/api/boards.md` (check: `test -f docs/guides/board-cli.md && grep -q board-cli.md docs/guides/api/boards.md`)
- [x] `cargo clippy --all-targets -- -D warnings`, rustdoc with warnings denied, the backend file-length check, and `make gen-check` pass
