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
branch: task/1231-1651-resolve-board-comment-threads
created_at: 2026-12-31T07:51:48Z
updated_at: 2026-12-31T08:32:36Z
---

# feat(board): let a person resolve a board comment thread and reopen it

## Overview

Board comment threads pile up: there is no way to put away a thread whose
question has been answered, so the longer one board is used, the more
finished threads the drawer and the counts on the drawing carry. Let a person
mark a thread resolved, which hides it without deleting it, and reopen it.

The comment drawer already shows either the list of an item's threads or one
open thread (`frontend/packages/apps/web/src/features/board/BoardCommentDrawer.tsx`,
`CommentThreadList.tsx`). Build on that screen:

- **Who.** Only the person resolves and reopens a thread, from the browser.
  The agent's `delta-board` commands cannot change the state: an agent that
  put a thread away could hide its answer before the person read it.
- **Where the state lives.** On the thread, shared across sessions as threads
  already are (they belong to the board's `id`). Add it to the store with a
  migration step (see `docs/guides/compatibility.md` and the ladder under
  `backend/crates/gateway/delta-sqlite/src/migrations/`); threads that exist
  before the migration are unresolved. Expose it on the thread shapes of the
  session board API (`docs/guides/api/boards.md`), with endpoints for the
  browser to resolve and reopen a thread, and regenerate the TypeScript
  bindings (`make gen`).
- **Hidden, not deleted.** A resolved thread leaves the drawer's list; the
  list ends in "Show N resolved", which shows the resolved threads, each of
  which can be opened, read and reopened. An open thread offers "Resolve"
  when unresolved and "Reopen" when resolved.
- **What resolved threads do not count toward.** Whether the drawer skips
  the list and opens the only thread, the comment badge's count on the
  drawing, and the number of threads awaiting the agent's reply. When every
  thread on an item is resolved, the badge goes away and the drawer shows the
  input that starts a thread, with "Show N resolved" to reach the old ones.
- **Replies.** A resolved thread takes no reply from the person: its reply
  input is replaced by "Reopen". When the agent's reply arrives in a resolved
  thread, the thread is reopened, so an answer is never buried where the
  person does not look.
- **The agent's list.** `delta-board comments` leaves resolved threads out
  by default and lists them with an option (say `--all`, matching the CLI's
  existing option style); the board CLI guide (`docs/guides/board-cli.md`)
  and the skill text the agent reads describe it. Keep the skill's current
  instruction that conclusions worth keeping belong on the board itself
  (node descriptions and labels).
- Update the user-facing description of board comments in
  `docs/guides/boards.md`.

Out of scope: per-session threads, and deleting threads.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A migration test shows a database from the previous version gaining
      the thread state, with its existing threads unresolved, and the schema
      gate's current version is bumped
- [x] A server test shows the browser resolving and reopening a thread, the
      state answered on the thread listing and the thread, and the same state
      seen from another session of the same board
- [x] A server test shows the agent's board API cannot resolve or reopen a
      thread
- [x] A server test shows the agent's reply in a resolved thread reopening
      it, and the person's reply to a resolved thread refused
- [x] A server or CLI test shows `delta-board comments` leaving out resolved
      threads by default and listing them with the option
- [x] A frontend test shows resolving the only thread on an item removing
      the badge and showing the input that starts a thread with
      "Show 1 resolved", and reopening it from there restoring the badge
- [x] A frontend test shows resolved threads left out of the list, of the
      skip-to-the-only-thread rule and of the awaiting-reply count, and
      "Show N resolved" listing them
- [x] A frontend test shows a resolved thread offering "Reopen" in place of
      its reply input
- [x] `docs/guides/api/boards.md`, `docs/guides/board-cli.md` and
      `docs/guides/boards.md` describe resolving and reopening
