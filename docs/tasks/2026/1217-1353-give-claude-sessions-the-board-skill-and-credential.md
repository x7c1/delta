---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board
perspectives: [completeness, clarity, rust-module-structure, error-type-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'cd backend && cargo fmt --all -- --check && cargo build && cargo test -p delta-usecase -p delta-bootstrap -p delta-server -p board-client -p tmux-driver && cargo clippy --all-targets -- -D warnings && RUSTDOCFLAGS="-D warnings" cargo doc -p delta-usecase -p delta-bootstrap -p delta-server --no-deps --document-private-items && cd .. && make check-backend-file-length gen-check check-desktop-build && grep -q "DELTA_BOARD_CREDENTIALS" docs/guides/security.md'
assignee: null
branch: task/1217-1353-give-claude-sessions-the-board-skill-and-credential
created_at: 2026-12-17T13:53:05Z
updated_at: 2026-12-17T14:35:51Z
---

# feat(board): give every Claude session the board skill and its credential

## Overview

The board API (`/board/*`) and the `delta-server board` command exist, but
no session can use them yet: nothing installs the command, tells the agent it
exists, or hands the session a board token. This task does all three for the
Claude sessions delta launches, so an agent can draw a board without any
setup and without a permission prompt for the command. Codex sessions are out
of scope.

The approach was tried by hand before: Claude Code loads a skill and a `bin/`
directory given with `--plugin-dir <dir>` for that session only, alongside
`--settings`, and reloads them on `--resume`; `permissions.allow` in the
settings file lets the command run without a prompt.

### The plugin directory

At server start, write a plugin directory under the data directory (add its
path to `DataLayout`, next to the session settings), replacing whatever an
earlier run left there:

- `.claude-plugin/plugin.json` with `"name": "delta"`, so the skill is
  `delta:board`.
- `skills/board/SKILL.md`: when to use it (the user mentions a board, a box,
  an arrow, or a `.board.json` file), that the agent never edits a
  `.board.json` file directly, the commands of
  `docs/guides/board-cli.md` with one line each, that ids are stable and
  minted by delta, that the agent does not place anything (delta lays the
  board out), and that `apply` batches many changes into one call. Keep the
  skill text in a file in the repository, embedded at build time, so it is
  reviewed like code.
- `bin/delta-board`: an executable `sh` script (mode `0755`) that runs the
  server's own executable with `board` and the arguments
  (`exec '<current executable>' board "$@"`, the path quoted for the shell).
  In a desktop install this is the desktop binary, which dispatches `board`
  itself.

### A credential per launch

Every time delta launches Claude for a session, fresh (`spawn_fresh.rs`) or
resumed (`open_session.rs`):

- Mint the session's board token (`BoardTokens::mint`; a re-mint replaces the
  earlier token, so a resumed session's old token stops working).
- Write the session's credentials file with `board_client::Credentials`
  and its `render` (`url`, `token`, `workdir`), at a path under the data directory derived from
  the session id, owner-only (`0600`, in a `0700` directory), before the pane
  starts.
- Add `--plugin-dir <plugin directory>` to the `claude` argv, next to
  `--settings`.
- Start the pane with `DELTA_BOARD_CREDENTIALS=<credentials file>` in its
  environment (take the name from `board-client`, which reads it). The settings file's `env` cannot carry it: one settings file
  serves every session. The path is not secret, so it may be on the command
  line (for example `env DELTA_BOARD_CREDENTIALS=<path> claude …`, or tmux's
  own option for a pane's environment); the token stays in the file.

The minting and the file live in the server, the launch decision in
`delta-usecase`. Put a port between them (a trait object field on the
interactor core, like `GhCli`, is fine), with a fake for the use-case tests.
A failure to write the credentials file fails the launch the way a failure to
write the settings file does.

### Permissions

Add `permissions.allow` to the rendered session settings with the rules that
let `delta-board` run without a prompt (`Bash(delta-board *)`, and the bare
`Bash(delta-board)`). Nothing else is allowed.

### Withdrawing the credential

When a session closes, is deleted, or its pane is found gone, revoke its
token and remove its credentials file. Do it where the server already learns
of those ends (for example on the `SessionClosed` and removal events it
broadcasts), so every path that ends a session is covered without touching
each one. At server start, remove every credentials file an earlier run left:
their tokens died with that run.

### Documentation

In `docs/guides/security.md`, describe the credentials file and
`DELTA_BOARD_CREDENTIALS` where the board token is described: who writes it,
its mode, when it is removed, and why its path but not its token is on a
command line. In `docs/guides/board-cli.md`, say that delta installs the
command into every Claude session it launches.

### Out of scope

Codex sessions, comments and their notification, watching board files, the
browser pane, and an agent that runs outside a delta session.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Use-case tests show a fresh launch and a resume each asking the port for a credential before the pane starts, and the pane's argv carrying `--plugin-dir <dir>` and `DELTA_BOARD_CREDENTIALS=<path>`; and a failed credential write failing the launch with no pane created
- [x] A test shows an adapter (Codex) launch unchanged: no credential, no `--plugin-dir`
- [x] Server tests show the credentials file written with mode `0600` in a `0700` directory, holding a token the board API accepts for that session's working directory
- [x] Server tests show the token refused (`401`) and the credentials file gone after the session closes, and after it is deleted
- [x] A server test shows a resume replacing the token: the earlier token is refused and the new one accepted
- [x] A test shows the plugin directory written at start with `plugin.json`, the skill, and an executable `bin/delta-board` that names the current executable and `board`
- [x] A settings test shows `permissions.allow` holding exactly the `delta-board` rules
- [x] `docs/guides/security.md` describes `DELTA_BOARD_CREDENTIALS` (check: `grep -q "DELTA_BOARD_CREDENTIALS" docs/guides/security.md`)
- [x] `cargo clippy --all-targets -- -D warnings`, rustdoc with warnings denied, the backend file-length check, `make gen-check`, and `make check-desktop-build` pass
