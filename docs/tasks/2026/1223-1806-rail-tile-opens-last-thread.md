---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint && ! grep -q "setActiveThread(item.main_thread_id)" frontend/packages/apps/web/src/features/navigator/NavigatorRail.tsx'
assignee: null
branch: task/1223-1806-rail-tile-opens-last-thread
created_at: 2026-12-23T18:03:37Z
updated_at: 2026-12-23T18:19:01Z
---

# fix(navigator): open the last viewed thread from a collapsed-rail tile

## Overview

With the session list collapsed to the narrow rail, clicking a session's tile
always opens that session's main thread, whichever thread the user was last
reading there. The tile's click handler calls `setFocusedSession(id)` and then
`setActiveThread(item.main_thread_id)`
(`frontend/packages/apps/web/src/features/navigator/NavigatorRail.tsx`,
`RailTile`). The rail has no sub-thread rows, so getting back to a sub-thread
means hovering the rail to float the full list and picking it again.

The store already remembers the thread active when focus last left each
session (`lastThreadBySession` in
`frontend/packages/apps/web/src/store/navStore.ts`), on every way of leaving
a session, but only the Ctrl+Tab session switch
(`switchSessionByShortcut`, used by
`frontend/packages/apps/web/src/features/navigator/useSessionSwitchShortcut.ts`)
reads it back.

Change the rail tile to behave like the shortcut:

- Clicking a tile of another session focuses it and opens the thread
  remembered for it, in the same store write, so the active thread does not
  pass through main. With nothing remembered (a session not visited since the
  page loaded), it opens main, as the shortcut does.
- Clicking the tile of the session already shown changes nothing: the thread
  being read stays active (the shortcut also does nothing for the focused
  session). Today the click switches it back to main.
- Cards in the expanded session list — including the list floated from the
  rail — keep opening main. That is the intended behaviour documented on
  `lastThreadBySession`: the card's sub-thread rows are right below it.
- What is remembered stays in memory only; after a reload, a tile opens main.

`lastThreadBySession` and `switchSessionByShortcut` (their names and doc
comments, and the comments that point at them, such as in
`useSessionSwitchShortcut.ts` and `WorkspaceScreen.tsx`) currently say the
remembered thread is read back only by the shortcut. Rename the action to a
name that fits both callers (for example `switchSessionToLastThread`) and
update every comment and test that describes the reader, so the store's
documentation states that the shortcut and the rail tile restore the
remembered thread and every other way into a session opens main.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test renders the rail and shows that after a sub-thread of session A
      was active, focusing session B, then clicking A's tile, makes that
      sub-thread the active thread (and that the active thread did not become
      A's main in between).
- [x] A test shows that clicking the tile of a session with nothing
      remembered opens its main thread.
- [x] A test shows that clicking the tile of the focused session while one of
      its sub-threads is active leaves that sub-thread active.
- [x] A test shows that clicking a session card in the expanded list still
      opens main even when a sub-thread is remembered for that session.
- [x] `RailTile` no longer calls `setActiveThread(item.main_thread_id)` (grep
      gate in `check_command`), and the frontend file-length, typecheck,
      test and lint checks pass.
