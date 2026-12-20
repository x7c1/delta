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
branch: task/1220-0303-comment-on-a-boards-nodes-and-edges-in-the-pane
created_at: 2026-12-19T18:03:00Z
updated_at: 2026-12-19T19:25:33Z
---

# feat(board): comment on a board's nodes and edges in the pane

## Overview

Board comments can be read and written through the browser API, a WebSocket
event says when they change, and a person's comment wakes the agent. The
board pane (`frontend/packages/apps/web/src/features/board/`) does not show
any of it. This task shows which nodes and edges have threads, and lets the
person open a thread, read it and write in it from the pane.

## Specification

- A node with threads shows a small badge with the number of comments at its
  top right. An edge shows it beside its label, or where its label would be
  when it has none.
- The badge looks different in two states, in this order of strength: a
  comment by the agent the person has not read (strongest: an agent's reply
  appears nowhere else), and awaiting the agent's reply.
- The toolbar of a selected node or edge gets a `Comment` action. Clicking a
  badge does the same.
- A thread opens in a drawer at the bottom of the board column, not floating
  over the drawing: the column is narrow, and the drawing moves when the
  agent changes it. The drawing stays visible above it, with the node or
  edge selected and highlighted while the drawer is open. Esc closes the
  drawer.
- The drawer shows the target's name and its threads; each thread's comments
  oldest first, each marked as the person's or the agent's; and an input at
  the bottom to reply, or to start a new thread when the target has none.
  Ctrl+Enter (Cmd+Enter on a Mac) sends and Enter adds a line, as in the
  composer and the node's Note field. After sending,
  it shows that the agent was notified, or that it was not and why (from the
  answer).
- Opening a thread marks it read. The keys of the drawer's input do not
  reach the board's own keys (undo, delete).
- New comments, from the agent or another pane, appear without reloading
  (the `board_comments_changed` event).
- Docs: `docs/guides/boards.md` — commenting.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Pane tests: a node and an edge with threads show a badge with the
      comment count; an unread agent comment and an awaiting reply show
      their distinct states
- [x] Pane tests: `Comment` on a selected node opens the drawer for it; a
      badge click does the same; Esc closes it
- [x] Pane tests: writing in the drawer starts a thread on a target with
      none and replies to the open thread otherwise; Ctrl+Enter (Cmd+Enter)
      sends and Enter adds a line; the notified / not notified answer is
      shown
- [x] Pane tests: opening a thread marks it read; Ctrl+Z and Delete typed in
      the drawer's input do not undo or remove anything on the board
- [x] Pane tests: a `board_comments_changed` event for the shown board brings
      in a new agent comment without a reload
