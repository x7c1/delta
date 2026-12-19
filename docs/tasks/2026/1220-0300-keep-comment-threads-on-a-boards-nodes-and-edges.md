---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-comments
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1220-0300-keep-comment-threads-on-a-boards-nodes-and-edges
created_at: 2026-12-19T18:00:00Z
updated_at: 2026-12-19T17:47:29Z
---

# feat(board): keep comment threads on a board's nodes and edges, and let the agent read and write them

## Overview

A board lets a person and the agent draw the same diagram, but they can only
talk about it in the session's conversation, where a remark about one node
scrolls away and nothing on the board shows it was ever discussed. This task
adds comment threads that belong to a node or an edge of a board, kept in
Delta's database, and gives the agent the API, CLI commands and skill text to
list, start, read and reply to them. The browser's side (API, live updates,
the pane) and the notification that wakes the agent come in later changes.

## Specification

- Storage (`backend/crates/gateway/delta-sqlite`): a new migration subject
  with a thread table and a comment table, following the conventions of
  `migrations/board_change.rs` (STRICT tables, CHECK constraints, ISO-8601
  text times; bump `SCHEMA_VERSION`).
  - A thread has a minted id (`t-<token>`, as node and edge ids are minted),
    the board's id (the `id` in the `.board.json` file, as `board_change`
    uses), its target (`node` or `edge`, and that node's or edge's id) and the
    time it was started.
  - A comment belongs to one thread (deleted with it), and has its author
    (`agent` or `person`), the session it was written from, its body and the
    time it was written. Like `board_change`, rows do not reference the
    session table, so a thread outlives the session that wrote in it.
  - A thread's target is not checked against the file in the database: the
    same board can differ between worktrees and branches. Threads whose target
    is not on the board as read now are left out of every listing, not
    deleted.
- A usecase port for it, beside `BoardChangeStore`
  (`ports/session_store/`), with the SQLite implementation and the in-memory
  fake used by usecase tests.
- Agent API (`/board/*`, declared in `delta-wire/src/endpoint/table.rs`,
  handlers in `delta-server/src/board_api/`, same credential and workdir rules
  as the other agent board endpoints):
  - list the threads of a board: for each, its id, target (kind, id, and the
    node's label or the edge's ends and label as the board has them now), the
    number of comments, who wrote last and when, and whether it is awaiting
    the agent's reply (its last comment is by a person). Threads awaiting a
    reply come first.
  - start a thread on a node or edge with a first comment, authored by
    `agent`; a target not on the board is refused (`unknown_node` /
    `unknown_edge`, as board operations refuse them).
  - read one thread with all its comments, oldest first.
  - reply to a thread, authored by `agent`.
  - A comment body is non-empty text, may span lines, and has an upper bound
    on its length that the API states in its error.
- CLI (`board-client`): `delta-board comments <board>`,
  `delta-board comment <board> <node-or-edge-id> --body <text>`,
  `delta-board thread <board> <thread-id>`,
  `delta-board reply <board> <thread-id> --body <text>`, with text output in
  the style of the existing formatters (`src/output/`). `delta-board show`
  also says how many threads await the agent's reply, as it already says how
  many changes are unread.
- Skill (`board-client/skill/SKILL.md`): what threads are for; reply in the
  thread, not again in the conversation; start a thread only for a question
  you cannot settle yourself and that is about one node or edge; write a
  conclusion that should last into the board itself (a node's note, a label)
  rather than leaving it only in a thread.
- Docs: `docs/guides/api/boards.md`, `docs/guides/board-cli.md`.

Out of scope here: the browser API, WebSocket events, notifying the agent,
and anything in the pane.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] SQLite tests: a thread and its comments are written and read back in
      order; deleting a thread deletes its comments; threads of one board are
      not listed for another
- [x] Migration tests pass with the new step registered and `SCHEMA_VERSION`
      bumped
- [x] Server tests for the agent endpoints: list, start, read and reply work
      for a board in the session's workdir; starting a thread on a node or
      edge that is not on the board is refused; a thread whose target is no
      longer on the board is left out of the list; a thread awaiting a reply
      is flagged and listed first; an empty or too long body is refused
- [x] CLI tests: each new command sends the request it should and prints the
      answer; `show` says how many threads await a reply
