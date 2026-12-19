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
branch: task/1220-0302-tell-the-agent-when-a-person-comments-on-a-board
created_at: 2026-12-19T18:02:00Z
updated_at: 2026-12-19T18:55:49Z
---

# feat(board): tell the agent when a person comments on a board

## Overview

A person can write in a board's comment threads through the browser API, but
the agent only finds out if it happens to run `delta-board comments`. A
comment is written to get an answer, so the agent should hear about it as
soon as it is written, without the person also sending a message. This task
sends the session a short prompt when a person comments, through the same
send queue the composer uses.

## Specification

- When a person starts a thread or replies through the browser API, Delta
  enqueues a send to that session's main thread
  (`Interactor::enqueue_send` with `SendTarget::Thread`, as
  `api/sends.rs` does for the composer). The session is the one the request
  names, which is the session whose pane the comment was written in.
- The prompt is one line that names the board by its path and tells the
  agent how to read and answer, e.g. ``New comments on the board
  docs/orders.board.json. Read them with `delta-board comments
  docs/orders.board.json` and reply in their threads.`` It does not carry the
  comment's text: the agent reads the threads, so the transcript does not
  accumulate comment bodies.
- While the agent is in a turn the send waits in the queue as any send does.
  When that session already has a send with the same text waiting in the
  queue (not yet typed), no second one is added, so comments written during
  one turn are announced once.
- A closed session is resumed by the send, as a composer send to a closed
  session already is. When the send cannot be made (the session cannot be
  resumed, its hooks are unreachable), the comment is still kept, the
  answer to the comment request says the agent was not notified and why, and
  the failure is logged.
- Comments written by the agent never notify.
- Docs: `docs/guides/boards.md` (what happens when you comment) and
  `docs/guides/api/boards.md` (the field in the answer).
- Skill (`backend/crates/gateway/board-client/skill/SKILL.md`): say what
  this notice is and that the agent answers in the threads. Its example
  output shows thread ids like `t-9c0d`; make them the real shape (`t-` and
  eight hex digits).

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Tests: a person's new thread and a person's reply each enqueue one send
      with the board's path to the session the request names; an agent's
      comment enqueues none
- [x] Tests: a second comment while the first notice is still waiting in the
      queue adds no send; a comment after the notice was typed adds a new one
- [x] Tests: a comment on a closed session's board resumes the session and
      delivers the notice (or, where the test harness cannot resume, the
      send goes through the same path the composer's send to a closed
      session takes)
- [x] Tests: when the send is refused, the comment is kept and the answer
      says the agent was not notified
