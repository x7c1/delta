---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -rqF "Reply here" docs/guides/'
assignee: null
branch: task/1231-1601-open-one-comment-thread-at-a-time
created_at: 2026-12-31T07:01:56Z
updated_at: 2026-12-31T07:35:21Z
---

# feat(board): open one comment thread at a time in the comment drawer

## Overview

The board's comment drawer
(`frontend/packages/apps/web/src/features/board/BoardCommentDrawer.tsx`)
shows every thread on the chosen node, edge, lane or group one after another,
with a single input at the bottom (`CommentReply.tsx`). With several threads,
the input replies in the first one until "Reply here" picks another. The mark
that shows which thread is picked is easy to miss, so a person reads one
thread and replies in another. And once an item has a thread, the input always
replies: a person cannot start a second thread from the screen, although the
store, the API (`POST /api/sessions/{id}/board/threads`) and the agent's
`delta-board comment` allow any number of threads per item.

Make the drawer show either the list of threads on the item or one open
thread, never both:

- **What it shows first.** With no thread on the item, the input that starts
  a thread, as now. With exactly one thread, that thread, opened directly.
  With two or more, the list.
- **The list.** One row per thread: the start of its first comment, the
  number of comments, the time of its last comment, and an unread mark when
  it has comments the person has not read. Activating a row opens that
  thread. The rows keep the server's order (threads awaiting the agent's
  reply first).
- **An open thread.** Its comments oldest first, and the reply input inside
  the thread, under its comments. "Reply here" goes away. A way back to the
  list is shown whenever the item has more than one thread.
- **New thread.** A "New thread" action in the list and in an open thread
  shows the input that starts a thread on the item. After the first comment
  is sent, the drawer shows that new thread.
- **Text not sent.** What is typed and not sent is kept per thread, and the
  input for a new thread keeps its own text per item (`keptReplies.ts` keeps
  it per item today). Moving between threads never sends text to a thread
  other than the one that is open.
- **Links from the conversation.** A link to a board comment in the
  conversation (the drawer's `reveal`) opens that comment's thread directly
  and scrolls to the comment, as it does today, even when the item has
  several threads.
- **Read marks.** Only the thread that is open is marked read
  (`POST /api/sessions/{id}/board/threads/{thread_id}/read`); showing the
  list marks nothing read.
- Keep what the drawer does today otherwise: its height and resizing, Escape
  and the close button, the "gone" state for an item that left the board, the
  outcome line after a send (`not_sent`, refused), and the notified mark.
- Update the user-facing description of board comments in
  `docs/guides/boards.md`.

Out of scope: resolving threads (a later change builds on this screen), and
any change to the server, the API or the agent's commands.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A frontend test shows the drawer's first view for an item with no
      thread (the input that starts one), with one thread (that thread open,
      with its reply input), and with two or more (the list, without an
      input)
- [x] A frontend test shows a list row carrying the start of the first
      comment, the comment count, the last comment's time and the unread
      mark, and opening its thread when activated; and the way back to the
      list from an open thread
- [x] A frontend test shows "New thread" from the list and from an open
      thread starting a second thread on the item, and the drawer showing the
      new thread after the send
- [x] A frontend test shows text typed in two threads, and in a new thread,
      kept apart while moving between them, and a send going to the thread
      that is open
- [x] A frontend test shows a comment link from the conversation opening that
      comment's thread directly on an item with several threads
- [x] A frontend test shows only the opened thread marked read, and the list
      marking nothing read
- [x] `docs/guides/boards.md` describes the list, the open thread and "New
      thread", and no longer mentions "Reply here" (the `grep` gate in
      `check_command`)
