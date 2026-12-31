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
branch: task/1231-1503-do-not-notify-codex-sessions-of-board-comments
created_at: 2026-12-31T06:03:11Z
updated_at: 2026-12-31T06:30:14Z
---

# fix(board): tell a Codex session's person that board comments are not sent to its agent

## Overview

When a person starts a board comment thread or replies in one through the
browser, the server sends the session a one-line prompt asking the agent to
run `delta-board comments <path>`
(`backend/crates/apps/delta-server/src/board_api/comment_notice.rs`,
`tell_the_agent`, called from `session_comment_threads.rs`). It does so
without looking at the session's agent provider. A Codex session has no
`delta-board` command (see `docs/guides/boards.md` and
`docs/guides/board-cli.md`: "Codex sessions do not get it"), so the prompt
asks the Codex agent to run a command it cannot run, and the browser reports
the comment as sent to the agent.

Change it so that a Codex session is never sent the prompt:

- `tell_the_agent` (or its caller) looks up the session's provider and, for a
  provider whose sessions do not get the `delta-board` command, enqueues
  nothing and answers `agent_notice` with `status: "not_sent"` and a `reason`
  saying that the session's agent (name the provider, e.g. Codex) cannot read
  board comments. Decide by the same rule that decides which sessions get the
  `delta-board` command and the board credentials, rather than a second,
  separately maintained list, so the two cannot drift apart. If that rule is
  only implicit today, give it one named home both places use.
- The comment is still kept, exactly as for any other `not_sent` answer, and
  the browser shows the reason with its existing `not_sent` handling
  (`frontend/packages/apps/web/src/features/board/comments.ts`,
  `CommentReply.tsx`); check that the reason reads well there, and adjust the
  frontend only if it does not.
- Nothing is logged as a warning for this case: it is the expected answer for
  a Codex session, not a failure. Keep the warning for real send failures.
- Write the failing test first: a server test that starts a thread and adds a
  reply through `POST /api/sessions/{id}/board/threads` (and
  `.../threads/{thread_id}/comments`) on a Codex session, showing today's bug
  (the prompt is enqueued), then make it pass.
- Update the guides: `docs/guides/api/boards.md` ("Telling the agent" and the
  `not_sent` bullet) and `docs/guides/boards.md` where it describes comments,
  saying that a Codex session's agent is not told and the browser says why.

Out of scope: giving Codex sessions a `delta-board` command, and changing the
notice for Claude sessions.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A server test shows that starting a thread on a Codex session keeps the
      comment, answers `agent_notice` `not_sent` with a reason naming the
      provider, and enqueues no send on the session
- [x] A server test shows the same for a reply to an existing thread on a
      Codex session
- [x] The existing tests that a Claude session is sent the prompt (`sent`,
      `already_waiting`) still pass unchanged in what they assert
- [x] `docs/guides/api/boards.md` and `docs/guides/boards.md` say that a Codex
      session's agent is not told of comments, and why
