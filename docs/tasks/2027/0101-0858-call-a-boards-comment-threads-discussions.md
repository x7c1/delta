---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, schema-design, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! git grep -qiE "comment[ _-]?threads?|board/threads" -- backend frontend docs/guides README.md ":!backend/crates/gateway/delta-sqlite/src/migrations" ":!backend/crates/gateway/delta-sqlite/src/store/tests/schema"'
assignee: null
branch: task/0101-0858-call-a-boards-comment-threads-discussions
created_at: 2026-12-31T23:58:59Z
updated_at: 2027-01-01T01:46:18Z
---

# refactor(board): call a board's comment threads discussions

## Overview

Delta uses the word "thread" for two different things: a branch of a
session's **conversation** (`Thread`, `ThreadId`, the main thread and its
sub-threads), and a run of **comments on a board's** node, edge, lane or group
(`CommentThread`). Both are on screen side by side, both are often just
`thread_id` in code, and a board comment's notice is now sent to a
conversation thread, so one sentence needs the word in both senses. Boards
have not been in a release yet, so the board's side can still change its name.

Call the board's one a **discussion** everywhere, and keep "thread" for the
conversation only. A single entry stays a **comment**. This is a rename: no
behaviour changes besides the names listed here.

- **Browser UI.** "New thread", "All threads", "Back to the thread", "Start a
  thread…", the "Threads" toolbar button, "Every thread here is resolved.",
  tooltips and accessible names, and the rest of the board pane's texts say
  discussion. Test ids, CSS classes, component, hook, file and icon names of
  the board pane follow.
- **`delta-board` and its skill.** `delta-board thread <board> <thread-id>`
  becomes `delta-board discussion <board> <discussion-id>`; there is no alias.
  `comments`, `comment` and `reply` keep their names, since they are about
  comments, but their arguments, help and output say discussion
  (`replied in discussion t-… on node …`, `started discussion t-… on …`).
  `backend/crates/gateway/board-client/skill/SKILL.md` follows, and so does
  the agent's `<delta-board-notice>` text
  (`backend/crates/apps/delta-server/src/board_api/comment_notice.rs`).
- **HTTP API and events.** `/board/board/threads…` and
  `/api/sessions/{id}/board/threads…` become `…/discussions…`, the board
  discussion's `thread_id` becomes `discussion_id` and `threads` becomes
  `discussions` in bodies and in `board_comments_changed`, and the board
  refusals `thread_not_found` and `thread_resolved` become
  `discussion_not_found` and `discussion_resolved`. The old routes are not
  kept. `conversation_thread_id` and `conversation_thread_not_found` name a
  conversation thread and stay. Regenerate the TypeScript bindings
  (`make gen`).
- **Code.** `CommentThread*` types, modules, functions and fields become
  `Discussion*` in every layer, back and front, tests and mocks included.
- **Database.** A new migration step renames the table `board_thread` to
  `board_discussion`, `board_comment.thread_id` to `discussion_id`, and their
  indexes. Declare it with `Step::destructive`, which is what makes the runner
  write a backup first, and bump `SCHEMA_VERSION`. Steps already on the ladder
  are history and are not edited: databases stamped with them exist. The
  foreign key and its cascade must still hold after the rename.
- **Docs.** `docs/guides/` and the README. Files under `docs/tasks/` are a
  record and stay as they are.

Three things must survive the rename:

- **Stored ids.** Discussion ids keep their `t-` prefix, for new ones too: the
  table's `CHECK` requires it and past conversations contain them.
- **Links in past conversations.** The transcript links to a comment by
  parsing what `delta-board` printed (`WRITTEN` in
  `frontend/packages/apps/web/src/features/transcript/boardCommentMarks.ts`).
  Transcripts already on disk say `replied in thread t-…` and
  `started thread t-…`, so the parser reads both the old and the new wording.
  Likewise, notice rows written with the old notice text are still drawn as
  notices.
- **Existing comments.** Every discussion and comment, with its author, times,
  read position and resolved state, is unchanged by the migration.

The conversation side is right as it is, and a sweep must not take it:
`Thread`, `ThreadId`, `thread_id` on sends and messages, the `thread` table,
"Timeline" and the session list's threads. Judge each `thread` in the board
code by which of the two it means; the notice's target is a conversation
thread.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] No "comment thread" in any spelling, and no `board/threads` route, is
      left in `backend/`, `frontend/`, `docs/guides/` and the README outside
      the migration ladder and its schema tests (the grep in `check_command`)
- [x] A migration test starts from a database at the previous version holding
      discussions with comments by the agent and by the person, read and
      unread, resolved and not, and shows every row with the same values after
      it, and deleting a discussion still deleting its comments
- [x] A test shows the migration writing a backup of a file database before it
      runs
- [x] A frontend test shows `boardCommentMarks` reading both the old
      `replied in thread` / `started thread` output and the new wording
- [x] A frontend test shows a notice with the old text and one with the new
      text both drawn as notice rows
- [x] CLI tests show `delta-board discussion` printing a discussion, and
      `delta-board thread` refused with the usage
- [x] The existing tests of comments, replies, read marks, resolving,
      reopening and notices pass under the new names

### Before merge (verified outside the check command)

- [x] On a copy of a database in daily use, the migration keeps the number and
      the content of discussions and comments, and `PRAGMA foreign_key_check`
      and `PRAGMA integrity_check` report nothing. The original is not opened
      for writing. Record counts only, never contents
- [x] In a browser on a throwaway server, a comment can be written on a board,
      replied to, resolved and reopened, and the pane says "discussion"
      throughout
