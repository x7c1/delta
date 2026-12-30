---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity, schema-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1230-0100-lighten-board-list-polling-and-expire-board-annexes
created_at: 2026-12-30T01:00:00Z
updated_at: 2026-12-30T02:03:32Z
---

# feat(board): answer an unchanged board list cheaply, and remove board data no one has looked at for 90 days

## Overview

Two gaps in how the server keeps boards.

1. **The board list is rebuilt every five seconds.** The board pane
   revalidates the session's board list every five seconds
   (`frontend/packages/apps/web/src/features/board/useSessionBoard.ts`), and
   each request makes the server walk the session's working directory to find
   `*.board.json` files. In a large repository that is a full directory scan
   every five seconds per open pane. Make an unchanged list cheap to answer:
   give the list a version (for example, a digest of the paths and revisions
   it returns, as a single board already has) and answer `304 Not Modified`
   to a request that carries the current one, the way a single board's
   request already does. If the scan itself is what costs, also avoid
   re-scanning more often than needed (for example, by caching the scan for
   a short interval, or invalidating it on writes Delta itself makes). Measure
   the scan on a large tree (a generated directory of, say, 50,000 files) before
   and after, and state the numbers in the report. Keep a board created,
   renamed or deleted by the agent or the person showing up in the list
   within the same five seconds as today.
2. **Board data with no board left stays in the database forever.** Threads
   and comments (`board_thread`, `board_comment`), the previous layout
   (`board_layout`), the person's change log (`board_change`) and the agent's
   read position (`board_change_cursor`) are keyed by `board_id` alone, and
   deleting a board's file leaves them. They are not removed at deletion,
   because the same board may still exist on another branch or worktree.
   Record when each board id was last seen — when it is listed and when it is
   opened — and, when the server starts, remove the data of every board id not
   seen for 90 days (the period named in one place). Rows that exist before
   this change have no such time: treat them as seen when the migration runs,
   so nothing is removed right after an update. Add the column or table with a
   migration step following the repository's compatibility policy
   (`docs/guides/compatibility.md`), and log how many board ids were removed.

Update the guides that describe the board list endpoint and what Delta keeps
(`docs/guides/api/boards.md`, `docs/guides/boards.md`) and the mock API.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A server test shows a board list request carrying the current version is
      answered `304` with no body, and one carrying an old version gets the
      list with the new version; a board added, renamed or removed changes the
      version
- [x] A web test shows the pane sends the list's version when it revalidates
      and keeps its list on a `304`
- [x] A store test shows listing or opening a board records when its id was
      seen, and that the start-up sweep removes every annex row of an id not
      seen for 90 days while keeping those seen within the period
- [x] A migration test shows rows that existed before the migration count as
      seen at migration time and are not removed by the next sweep
