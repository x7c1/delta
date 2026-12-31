---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/0101-0302-notify-board-comments-in-the-open-thread
created_at: 2026-12-31T18:02:55Z
updated_at: 2026-12-31T18:49:28Z
---

# fix(board): send a board comment's notice to the conversation thread it was written from

## Overview

When a person starts a board comment thread or replies in one through the
browser, Delta tells the agent with a one-line `<delta-board-notice>` prompt
(`backend/crates/apps/delta-server/src/board_api/comment_notice.rs`). That
prompt always goes to the session's **main** conversation thread:
`enqueue_notice` looks up `main_thread_id` and enqueues there. A person who is
working in a sub-thread of the conversation and writes a board comment sees
the notice row and the agent's reply (with its link back to the board) land
in main instead of the sub-thread they were in. A composer send goes to the
thread that is open when it is sent; the board notice should behave the same.

Change it so the notice goes to the conversation thread that was open in the
browser when the person sent the comment:

- **API.** The two browser endpoints that write a person's comment —
  `POST /api/sessions/{id}/board/threads` (start a thread) and
  `POST /api/sessions/{id}/board/threads/{thread_id}/comments` (reply) — take
  an optional conversation thread id in their request body (name it so it
  cannot be confused with the board comment thread's id, e.g.
  `conversation_thread_id`; follow the existing wire naming in `delta-wire`).
  - Given, and a thread of the session the path names: the notice is
    enqueued to that thread.
  - Absent: the notice goes to the session's main thread, as today (older
    clients keep working).
  - Given, but the thread does not exist or belongs to another session: the
    request is refused (4xx with a code, following the refusals table in
    `docs/guides/api/boards.md`), and **nothing is written** — the comment is
    not kept. Validate before writing the comment.
- **Browser.** The web app passes the conversation thread that is open at the
  moment of sending (the transcript's `activeThreadId`, see
  `frontend/packages/apps/web/src/features/transcript/TranscriptPane.tsx`) when
  it starts a board comment thread or replies in one
  (`frontend/packages/gateway/api-client/src/board-endpoints.ts` and the
  board comment drawer under `features/board/`). If no conversation thread is
  known, it omits the field. Regenerate the TypeScript bindings (`make gen`)
  after changing the wire types.
- **De-duplication is unchanged.** While a notice with the same text is
  already waiting, untyped, anywhere in the session, no second one is added,
  even if the second comment was written from a different conversation
  thread (`enqueue_to_thread_unless_waiting` already checks the whole
  session; keep it so). The agent's reply then appears in the thread of the
  notice that was queued first. Document this.
- **Reproduce first.** Write the server test that shows a comment written
  from a sub-thread producing a notice on that sub-thread (failing on the
  current code) before changing the code.
- **Docs.** Update `docs/guides/api/boards.md` ("Browser comment threads",
  "Telling the agent", the refusal table) and the user-facing description in
  `docs/guides/boards.md` if it says the notice goes to main.

Out of scope: the agent's own comments (`/board/*` endpoints), which send no
notice; Codex sessions, which are still sent nothing.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A server test shows a person's new thread and a person's reply, each
      sent with a sub-thread's id, enqueuing the notice on that sub-thread
- [x] A server test shows a comment sent without the conversation thread id
      enqueuing the notice on the session's main thread
- [x] A server test shows a comment sent with a thread id of another session,
      and with an unknown thread id, refused with nothing written (the board
      thread listing is unchanged)
- [x] A server test shows a second comment, written from a different
      conversation thread while the first notice still waits untyped, adding
      no second notice
- [x] A frontend test shows starting a board comment thread and replying in
      one sending the conversation thread open at that moment
- [x] `docs/guides/api/boards.md` describes the conversation thread id, where
      the notice goes, the refusal, and the unchanged de-duplication
