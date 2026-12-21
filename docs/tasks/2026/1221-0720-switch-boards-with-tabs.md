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
branch: task/1221-0720-switch-boards-with-tabs
created_at: 2026-12-21T07:20:29Z
updated_at: 2026-12-21T07:37:10Z
---

# feat(board): switch boards with tabs, and remember the chosen board across reloads

## Overview

All paths below are under `frontend/packages/apps/web/src/features/`.

The board pane's header (`board/BoardPane.tsx`) shows a select box
(`board-picker`) in place of the title only when the session has two or more
boards. It is easy to miss that boards can be switched, and with one board
nothing says a session can have several. The choice is held in memory
(`useBoardChoiceStore` in `board/useSessionBoard.ts`) and is forgotten on a
page reload.

- Replace the select box with a row of tabs. Match the look and structure of
  `new-session/NewSessionTabBar.tsx`: `role="tablist"`, `role="tab"`,
  `aria-selected`, and the chosen tab's `bg-accent/10 text-accent ring-1`
  styling.
- Show the tabs even with a single board, so the look does not depend on the
  count. With no board, keep today's empty state.
- When the tabs do not fit, scroll them horizontally and bring the chosen tab
  into view. Do not wrap onto several rows (it would shrink the drawing). The
  pane can be as narrow as 15rem.
- Truncate a long title at a fixed width; the tooltip shows the full title and
  the board's path. Keep today's rule (`boardName`) of adding the path when two
  boards share a title.
- Keep the server's order (by path).
- Remember the chosen board per session across page reloads (for example in
  `localStorage`, keyed by the session, with reads and writes guarded so that a
  storage failure falls back to the in-memory choice). When the remembered board
  is no longer listed, show the first board, as today.
- Update tests that find the picker (`board-picker`), and `docs/guides/boards.md`
  where it describes switching boards.

Guard: which board is shown when nothing was chosen (the first listed) and the
empty state with no boards stay as they are.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test with one board asserts a tablist with one selected tab.
- [x] A test with two boards selects the second tab and asserts the pane shows
  that board and the tab is `aria-selected`.
- [x] A test asserts two boards with the same title get tabs that also show
  their paths.
- [x] A test asserts a long title is truncated and its tooltip holds the full
  title and the path.
- [x] A test chooses a board, remounts the pane as after a reload (fresh
  in-memory state), and asserts the same board is shown; and a test where the
  remembered board is gone asserts the first board is shown.
- [x] A test asserts the tablist scrolls horizontally rather than wrapping
  (its overflow style) and that choosing a tab brings it into view
  (`scrollIntoView` called on it).
- [x] `make check` passes.
