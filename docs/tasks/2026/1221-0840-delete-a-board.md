---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1221-0840-delete-a-board
created_at: 2026-12-21T08:40:00Z
updated_at: 2026-12-21T09:10:09Z
---

# feat(board): delete a board from its tab or with `rm-board`

## Overview

A board can only be removed today by deleting its `.board.json` file by hand;
neither the pane nor the CLI offers it. With boards shown as tabs, a session
collects boards it no longer needs.

- Pane (`frontend/packages/apps/web/src/features/board/BoardTabs.tsx` and
  `BoardPane.tsx`): like a browser tab, each board tab has a close-style `×`
  button that appears only while the tab is hovered or has keyboard focus
  (focus within the tab). Its accessible name is "Delete board <title>".
- Pressing it opens a confirmation dialog built with the ui-kit `Dialog`. The
  dialog shows the board's title and path, says the file will be deleted, and
  says Ctrl+Z cannot bring it back. Cancel deletes nothing; confirming deletes.
- Deleting removes the `.board.json` file only. The board's data kept by Delta
  in its database (comment threads, the previous layout, the change log, read
  positions) is left in place, because a board with the same id can still
  exist in another worktree or branch, and restoring the file (for example
  with git) brings its threads and layout back.
- Deletion is not recorded in the pane's undo history.
- If the deleted board was the chosen tab, choose its right neighbour, or the
  left one when there is none. Deleting the last board shows today's "no board
  yet" empty state.
- Other open panes learn of the deletion the way they learn of `board_changed`,
  and reload the board list.
- Server: an endpoint to delete a session's board, with the same session and
  path checks the other board endpoints apply (the path must name a board the
  session can see; it must end in `.board.json`), and the same board lock
  writes take. Document it in `docs/guides/api/boards.md`.
- CLI (`backend/crates/gateway/board-client`): `delta-board rm-board <board>`.
  Update the usage text, `docs/guides/board-cli.md`, and the skill
  (`backend/crates/gateway/board-client/skill/SKILL.md`), which must say to use
  it only when the person asks for a board to be deleted.
- Update `docs/guides/boards.md`.

Guard: deleting never touches the database rows of the board, and no file
other than the named `.board.json` is removed.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A server test deletes a board through the endpoint and asserts the file
  is gone, the board's threads and layout rows are still in the database, and
  the event that makes panes reload the list is sent; a path that is not a
  `.board.json` the session can see is refused and nothing is removed.
- [x] A server test restores the deleted file and asserts its threads are
  served again.
- [x] A CLI test covers `rm-board <board>`.
- [x] Pane tests: the `×` is hidden until the tab is hovered or focused;
  cancelling the dialog deletes nothing; confirming sends the delete and moves
  to the right neighbour (or the left one when the deleted tab was last);
  deleting the only board shows the empty state.
- [x] `make check` passes.
