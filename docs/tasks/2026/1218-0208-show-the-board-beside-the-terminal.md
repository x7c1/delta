---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint'
assignee: null
branch: task/1218-0208-show-the-board-beside-the-terminal
created_at: 2026-12-18T02:08:00Z
updated_at: 2026-12-18T03:29:00Z
---

# feat(board): show the board pane beside the terminal, each with its own width

## Overview

The workspace (`frontend/packages/apps/web/src/features/workspace/WorkspaceScreen.tsx`)
has one right column. It holds the terminal, the comms log, or — when the user
opens it — the board, which covers the other two. The column's width is the
terminal's (`terminalWidth` in `store/navStore.ts`, set by
`TerminalResizeHandle`), sized for a terminal, so the board is drawn far too
narrow.

On a large display there is room for all three. This task gives the board its
own column, between the conversation and the terminal, opened and closed on its
own and sized on its own. Which panes are shown is the user's choice: on a
small laptop one at a time, on a large display all of them.

## Specification

### Large screens (the existing `isLargeScreen` breakpoint)

- Order, left to right: the conversation, the board, then the terminal or the
  comms log.
- The board and the terminal (or comms log) are independent: each is opened
  and closed with its own toggle and its own per-session open state, as today
  (`boardOpenBySession`, `terminalOpenBySession`). Opening the board no
  longer hides the terminal; the terminal stays attached as it is today.
- Each column has its own width and its own drag handle on its left edge:
  - the terminal keeps `terminalWidth` and `TerminalResizeHandle`;
  - the board gets a persisted `boardWidth` in the nav store, with a default
    wider than the terminal's and its own clamp, and a resize handle that
    works the same way. The board handle's new width is the distance from the
    pointer to the board column's right edge (the terminal column's left edge
    when it is shown), not to the viewport's edge.
- The conversation keeps a minimum width. When the board and the terminal
  together would leave less than that, shrink the board first (the terminal's
  width is what the user set for its columns). Widths stored in the nav store
  are the user's choice; clamping to the window happens at render time and
  does not overwrite them.
- The board's fit-to-view and layout follow the column's width as it changes
  (React Flow reacts to the container's size).

### Small screens

- Keep today's behaviour: one overlay on the right; the board, when open,
  covers the terminal or comms log; closing it brings that pane back.

### Persisted state

- Add `boardWidth` to the nav store's persisted fields, with the store's usual
  migration so a stored state without it loads with the default.
- Update the comments in `WorkspaceScreen.tsx`, `TerminalResizeHandle.tsx` and
  `navStore.ts` that describe the right pane as one column the board takes
  over, so they match the new layout.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Workspace tests on a large screen: the board and the terminal are shown
      together when both are open, the board to the left of the terminal;
      closing either leaves the other; the board alone and the terminal alone
      each still work
- [x] Workspace tests on a small screen: opening the board covers the terminal
      and closing it brings the terminal back, as before
- [x] Nav store tests: `boardWidth` is clamped, persisted, and defaulted when a
      stored state lacks it; the board's resize handle sets it from the
      pointer's distance to the column's right edge
