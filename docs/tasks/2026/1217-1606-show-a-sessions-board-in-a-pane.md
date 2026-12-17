---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board
perspectives: [completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint && grep -q "board_changed" frontend/packages/apps/web/src/features/board/useSessionBoard.ts && test -f docs/guides/boards.md'
assignee: null
branch: task/1217-1606-show-a-sessions-board-in-a-pane
created_at: 2026-12-17T16:06:27Z
updated_at: 2026-12-17T16:35:52Z
---

# feat(board): show a session's board in a pane beside the conversation

## Overview

An agent can now draw boards through the `delta-board` command, and the
browser can read them: `GET /api/sessions/{id}/boards` lists a session's
boards, `GET /api/sessions/{id}/board?path=` reads one with its `revision`
(answering `304` to a matching `If-None-Match`), and `/ws` carries a
`board_changed` event after every write through the API
(`docs/guides/api/boards.md`, `docs/guides/live-channels.md`). This task adds
the pane that shows the board to the user, beside the conversation, read-only.

The board file holds meaning only: nodes, edges, labels and notes, never a
position. Delta lays the board out, and the layout must be replaceable, so it
sits behind one function. Rendering uses React Flow (`@xyflow/react`) and the
first layout is ELK's layered algorithm (`elkjs`).

Out of scope here: comments, pointing at a node, editing from the pane, keeping
the layout across a reload (a later task stores it on the server), and nested
boxes.

## Specification

### The layout boundary

- A module `features/board/layout.ts` (under
  `frontend/packages/apps/web/src/`) exports
  `layout(board, sizes, previous) -> Promise<BoardLayout>`:
  - `board` is the wire `Board` (nodes and edges, no coordinates);
  - `sizes` gives each node's measured width and height;
  - `previous` is the last result for the same board, or `null`;
  - `BoardLayout` holds an absolute rectangle per node id and a polyline
    (a list of points) per edge id.
- This module is the only place that imports `elkjs`. Nothing else in the pane
  computes a position, and React Flow does not route edges: the pane draws the
  returned polylines as they are.
- With `previous`, the layout keeps what the reader already knows: run ELK
  layered with its interactive strategies (cycle breaking, layering, crossing
  minimisation and node placement), seeded with the previous positions; a new
  node is seeded just below the nodes it connects to. Without `previous`, lay
  out from scratch.
- Lay out top to bottom with orthogonal edge routing.

### Measuring nodes

- A node shows its label, and its note under it in a smaller, muted style
  when it has one.
- Size each node from its rendered text in the pane's font (for example with
  canvas `measureText`, wrapping a long label or note at a fixed maximum
  width), not from a character count. The size given to the layout is the
  size the node renders at.

### The pane

- The right pane of the workspace gains a **Board** window for the focused
  session, opened with a "Board" button in the same top-right slot as the
  existing Terminal and Comms reopen buttons, and closed with a close button
  in the pane's header. Its open state is per session, kept the way the
  terminal's is (`navStore`).
- While the board is open it takes the right pane; the terminal stays mounted
  (hidden), exactly as it already is when hidden, so no `/pty` bridge drops.
  Closing the board brings back whichever window was there.
- The pane's header names the board shown. When the session has more than one
  board, the header has a picker listing them by title (with the path for
  boards sharing a title); the choice is remembered per session for this page
  load. With one board, it is shown without a picker. With none, the pane says
  that the session has no board yet and that the agent can draw one when asked.
- The board view:
  - React Flow with the nodes placed at the layout's rectangles and the edges
    drawn along its polylines, each edge's label at the middle of its route,
    with an arrowhead at the target;
  - nodes cannot be dragged, connected, or deleted from the pane; the user can
    pan and zoom;
  - the view fits the whole board when a board is first shown, and keeps the
    user's pan and zoom across later updates of the same board;
  - colours follow delta's light and dark themes.
- When a board's layout changes because the board changed, nodes move to their
  new places with a short transition, and edges are hidden while nodes move,
  then shown at their new routes. Respect `prefers-reduced-motion` (and
  delta's own visual-effects setting, if it governs motion) by moving without
  the transition.
- The previous layout for each board is held in memory for the page's life,
  keyed by session and board path, so updates move little; a reload lays the
  board out afresh.
- A board that cannot be read (the server answers an error, for example an
  invalid file) shows the server's error message in the pane, with the path,
  instead of a diagram; the picker still works.
- Load the pane's code (React Flow, ELK, the layout) with `React.lazy`, so
  the workspace's main bundle does not grow by them.

### Keeping the board current

- A hook `features/board/useSessionBoard.ts` reads the list and the chosen
  board through TanStack Query, with query keys added to the api-client's
  `query-keys.ts` and request functions in `@delta/api-client`.
- The board read sends `If-None-Match` with the revision it holds; a `304`
  keeps the held board and does not re-run the layout.
- The pane revalidates the board, and the list:
  - when a `board_changed` event for the focused session arrives on `/ws`
    (handled where the other session events are applied), for the board it
    names; a change to a board not shown refreshes the list only;
  - when the window regains focus;
  - every 5 seconds while the pane is open and the page is visible, so a
    change made to the file outside the API (an editor, `git checkout`)
    appears without delta watching files.

### Dependencies

- Add `@xyflow/react` and `elkjs` to `@delta/web`. Import ELK from
  `elkjs/lib/elk.bundled.js` (no worker setup); laying out on the main thread
  is fine for the board sizes expected now.

### Docs

- `docs/guides/boards.md`, user-facing: what a board is, that the agent draws
  it with the `delta-board` command, how to open the pane, how to pick a
  board, that the pane is read-only, that delta lays the board out, and that a
  board changed outside delta appears within a few seconds. Link it from
  `docs/guides/board-cli.md` and from `docs/guides/README.md` (or the guides
  index that exists).

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `layout` places every node and routes every edge of a board, and only
      `features/board/layout.ts` imports `elkjs` (a test or a lint rule checks
      the import)
- [x] With the previous layout, adding one node to a board of about ten nodes
      in a chain-and-branch shape moves at most three of the existing nodes by
      more than a small threshold (a test with a fixed board)
- [x] The pane shows the empty state, a single board without a picker, and a
      picker for several boards (component tests with the api-mocks handlers
      for the two board endpoints)
- [x] A `board_changed` event for the shown board refetches it and re-renders
      the changed label; a `304` answer does not re-run the layout (tests)
- [x] A board that the server cannot read shows the server's message and the
      path (test)
- [x] The workspace offers the Board button and the board takes the right pane
      while the terminal stays mounted (a `WorkspaceScreen` test)
- [x] `make check-frontend-file-length check-frontend-typecheck
      check-frontend-test check-frontend-lint` passes

## Notes

- Code to read first:
  - `frontend/packages/apps/web/src/features/workspace/WorkspaceScreen.tsx`
    (the right pane, its reopen buttons, the terminal kept mounted);
  - `frontend/packages/apps/web/src/store/navStore.ts` (per-session open
    state);
  - `frontend/packages/apps/web/src/data/applySessionEvent.ts` and
    `useSessionEvents.ts` (where `/ws` events are applied);
  - `frontend/packages/gateway/api-client/src/` (request functions, query
    keys) and `frontend/packages/testing/api-mocks/` (msw handlers);
  - `frontend/packages/apps/web/src/features/comms/CommsLogPane.tsx` (a
    simpler right-pane window).
- The wire types `Board`, `BoardNode`, `BoardEdge`, `BoardEntry`,
  `BoardListResponse`, `BoardResponse` and `BoardErrorBody` are exported from
  `@delta/wire-gen`.
- A layout that keeps the previous picture may add crossings over many
  edits. A "re-arrange" action that lays the board out from scratch is a
  later task; do not add it here.
