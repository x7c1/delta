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
branch: task/1220-0301-let-the-browser-read-and-write-board-comments
created_at: 2026-12-19T18:01:00Z
updated_at: 2026-12-19T18:24:59Z
---

# feat(board): let the browser read and write board comments and hear when they change

## Overview

Comment threads on a board's nodes and edges are stored by Delta and the
agent reads and writes them through the board API (`/board/*`). The browser
cannot reach them yet. This task adds the browser's side: an API under the
session's boards, a record of what the person has read, and a WebSocket
event so an open pane learns at once that a thread changed. The pane itself
comes in a later change.

## Specification

- Browser API under `/api/sessions/{id}/board/...`, next to the session
  board endpoints (`list_session_boards.rs`, `get_session_board.rs`,
  `apply_session_board_ops.rs`), with the same authentication and the same
  rule for finding the board in the session's workdir:
  - list the threads of a board, with what the agent's list gives (target,
    number of comments, last author and time, awaiting the agent's reply)
    plus whether the thread holds a comment by the agent that the person has
    not read.
  - start a thread on a node or edge with a first comment, authored by
    `person` and recorded with the session the request names.
  - read one thread with all its comments.
  - reply to a thread, authored by `person`.
  - mark a thread read by the person up to its latest comment.
- What the person has read is kept per thread in the database (one person
  uses a Delta server). A comment the person writes counts as read.
- A WebSocket event (`board_comments_changed`, defined next to
  `board_changed` in `delta-usecase` `SessionEvent`, `delta-wire`
  `session_event`, and the event kind registry) is broadcast whenever a
  comment is written or a thread is marked read, through either API. It names
  the session the write came from, the board (its path, as `board_changed`
  does) and the thread.
- Frontend data layer: queries and mutations in `@delta/api-client`
  (`board-queries.ts` and the cache helpers), handling of the event in
  `applySessionEvent.ts` (refresh the comments of that board), and handlers
  in `@delta/api-mocks` so pane tests can use them. The generated TypeScript
  wire types follow (`make gen`).
- Docs: `docs/guides/api/boards.md`.

Out of scope here: notifying the agent of a person's comment, and the pane.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Server tests for the browser endpoints: list, start, read, reply and
      mark-read work for a board in the session's workdir; a target not on
      the board is refused; comments written through the browser are
      authored by `person` with the session recorded
- [x] Server or store tests: a thread whose latest comment is by the agent is
      unread for the person until marked read; a comment the person writes
      leaves the thread read
- [x] Wire tests: the `board_comments_changed` event serializes as specified
      and is listed in the event kind registry
- [x] Server tests: writing a comment through either API and marking a
      thread read each broadcast `board_comments_changed`
- [x] Frontend tests: receiving `board_comments_changed` refreshes that
      board's comment queries; the mock handlers answer list, start, read,
      reply and mark-read
