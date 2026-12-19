---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-edit
perspectives: [completeness, clarity, rust-module-structure, error-type-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-backend-fmt check-backend-build check-backend-test check-backend-clippy check-backend-doc check-backend-file-length check-gen check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint && grep -q "### \`changes\`" docs/guides/board-cli.md && grep -q "GET /board/board/changes" docs/guides/api/boards.md && grep -q "delta-board changes" backend/crates/gateway/board-client/skill/SKILL.md'
assignee: null
branch: task/1219-0002-tell-the-agent-what-the-user-changed-on-a-board
created_at: 2026-12-18T15:20:00Z
updated_at: 2026-12-18T16:39:30Z
---

# feat(board): tell the agent what the user changed on a board

## Overview

A person can now change a session's board from the browser
(`POST /api/sessions/{id}/board/ops`), and an agent changes it with the
`delta-board` command (`POST /board/board/ops`). The agent has no way to
learn what the person changed since it last looked, other than reading the
whole board again and guessing. A board is a shared drawing the two edit in
turns, so the agent needs "what did the user change since I last looked".

This task records every operation applied through Delta, by whom, and adds a
`changes` command that answers the person's operations on a board since this
session last asked. It also gathers the `delta-board` command descriptions,
now spread over three files, into one place, since this task adds a command.

## Specification

Recording:

- Every batch applied through either change endpoint is recorded in Delta's
  database, by board id (the id in the board file, so a renamed or moved
  board keeps its history): when, which session, the author (`agent` or
  `person`, as the `board_changed` event says), and for each operation a
  self-contained description of what it did — the kind (node added, set,
  removed; edge added, set, removed), the ids, and the labels and notes the
  reader needs (the new label of an added or renamed node, the old and new
  label of a rename, the label of a removed node, the two ends of an edge
  with their labels, an edge label set or cleared, the edges a node removal
  took with it). Record what the apply did (`delta_model::Applied` plus the
  board before and after), not the request.
- Recording happens after the write, outside the board file's lock is fine;
  a failure to record is logged with its cause chain and does not fail the
  change the board already took. A refused batch records nothing. Creating a
  board records nothing.
- Keep at most the newest 1000 operations per board; drop older ones when
  recording.
- Changes made outside Delta (editing the file by hand, `git checkout`) are
  not recorded; say so in the docs.

Reading:

- `GET /board/board/changes?path=…` (board token) answers the operations by
  `person` on that board recorded after this session's cursor for the board,
  oldest first, and moves the cursor to the newest recorded operation (of
  any author). The cursor is kept per session and board id in the database.
  The first call for a board answers every recorded `person` operation (the
  newest 100 at most, with a flag saying older ones were left out). An
  `?all=true` query includes the agent's own operations too, without
  changing which are counted.
- `GET /board/board` (and so `delta-board show`) also answers how many
  `person` operations are newer than the cursor, without moving it, so the
  agent notices there is something to read.
- `delta-board changes <board> [--all]` prints them, one per line, readable
  without the board at hand, for example
  `person  renamed node n-1a2b "API" -> "API server"`,
  `person  removed node n-3c4d "Cache" (and edge e-5e6f to "Database")`,
  `person  added edge e-7a8b "API" -> "Queue" "enqueues"`.
  With nothing new it prints `no changes by the user since you last looked`.
  `show` prints a line such as
  `3 changes by the user since you last looked; run delta-board changes`
  after the board's title when the count is not zero.
- The board skill (`backend/crates/gateway/board-client/skill/SKILL.md`)
  tells the agent that the user edits boards too, to run
  `delta-board changes <board>` before changing a board the user may have
  edited and when `show` reports changes, and how to read its output.

Command descriptions in one place:

- Each `delta-board` command's name, usage line, options and help text are
  written once (today the usage table is in `board-client/src/usage.rs`, the
  option specs in `command/spec.rs`, the building in `command/build.rs`).
  Restructure so adding a command means adding one description; keep the
  printed usage and help text as they are apart from the new command.

Docs: `docs/guides/api/boards.md` (the endpoint, the count on the read, what
is recorded and what is not), `docs/guides/board-cli.md` (a `### \`changes\``
section and the command list).

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Server tests: operations applied through `/api/*` and `/board/*` are
      recorded with their author; a refused batch and a create record
      nothing; a renamed board file keeps its history (same board id)
- [x] Server tests: `changes` answers only `person` operations after the
      session's cursor, oldest first, and moves the cursor; a second call
      with nothing new answers none; two sessions keep separate cursors;
      `all=true` includes the agent's operations; the first call caps at 100
      with the left-out flag set
- [x] Server tests: the board read answers the count of unread `person`
      operations without moving the cursor
- [x] Store tests: recording keeps at most the newest 1000 operations of a
      board
- [x] CLI tests: `changes` prints each kind of operation in its readable
      form and the "no changes" line; `show` prints the count line only when
      it is not zero
- [x] CLI tests: the usage and `--help` texts of the existing commands are
      unchanged by the restructuring
- [x] Docs and skill mention the command and the endpoint (greps appended to
      the check command)
