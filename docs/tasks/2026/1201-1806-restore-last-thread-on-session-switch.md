---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check"
assignee: null
branch: task/1201-1806-restore-last-thread-on-session-switch
created_at: 2026-12-01T18:02:10Z
updated_at: 2026-12-01T18:43:00Z
---

# feat(web): reopen the last viewed thread when switching sessions with Ctrl+Tab

## Overview

In the desktop shell, Ctrl+Tab / Ctrl+Shift+Tab move the focus to the next /
previous session of the navigator
(`frontend/packages/apps/web/src/features/navigator/useSessionSwitchShortcut.ts`).
The move goes through `setFocusedSession` in
`frontend/packages/apps/web/src/store/navStore.ts`, whose `focusChange`
clears `activeThreadId`, and `WorkspaceScreen` then reconciles the null
thread to the focused session's main thread. So a user who has a sub-thread
open, presses Ctrl+Tab to look at another session and Ctrl+Shift+Tab to come
back, lands on main instead of the sub-thread they were reading.

Remember, per session, the thread that was active when the focus left that
session, and restore it when the focus comes back **through Ctrl+Tab /
Ctrl+Shift+Tab only**:

- Record the thread on every way of leaving a session, not only on Ctrl+Tab:
  a navigator card click, a sub-thread click that focuses another session,
  starting a new session, the workspace's own reconcile
  (`reconcileFocusedSession`), and Ctrl+Tab itself. Whatever the way out, the
  thread the user was looking at in that session is the one to come back to.
- Restore only on the Ctrl+Tab / Ctrl+Shift+Tab move. A card click, a
  notification, cancelling a new session (`cancelNewSession`) and every other
  focus change keep opening main, as today. Give the shortcut its own store
  action (or an option on the existing one) rather than changing what
  `setFocusedSession` does for its other callers.
- A session with nothing remembered opens main, as today.
- When the remembered thread no longer exists in that session, fall back to
  main. `WorkspaceScreen`'s active-thread reconcile already replaces an
  active thread that is not among the focused session's threads with main;
  rely on it, and make sure it does not replace the restored thread with main
  while the session's threads are still loading or while the threads shown
  belong to the previous session.
- Keep the remembered threads in memory only: they are not persisted to
  localStorage (leave them out of the store's `partialize`), so a reload
  starts with nothing remembered.
- The restored thread must reach `activeThreadId` without passing through the
  session's main thread on the way. Restoring by first going to main and then
  to the sub-thread would make the transcript jump to main's tail and clear
  main's unread badge, which the user did not look at.
- A pending cross-lane jump intent (`activeThreadJumpTarget`) only describes the
  session being left, so it is still cleared on the switch.

The key handling itself (which keys, the capture-phase listener, not wrapping
at either end) is unchanged and was verified on the desktop shell when it was
added; this task changes only what the move does with the active thread.

Update the doc comments of the touched store fields and actions, and of
`useSessionSwitchShortcut`, to describe the new behaviour.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test shows: with a sub-thread active in session A, Ctrl+Tab to session B
      and Ctrl+Shift+Tab back to A makes the sub-thread active in A again
- [x] A test records every change of `activeThreadId` in the store during the
      return to A (through the shortcut and `WorkspaceScreen`'s reconcile, with
      A's threads loading and then loaded) and shows that the recorded values
      never include A's main thread
- [x] A test shows: a thread remembered when A was left by a card click (or any
      focus change other than the shortcut) is restored when A is reached by
      Ctrl+Tab
- [x] A test shows: reaching A by a card click (`setFocusedSession`) opens A's
      main even when a sub-thread is remembered for A, and `cancelNewSession`
      back to A opens main as well
- [x] A test shows: when the remembered thread is no longer among A's threads,
      the Ctrl+Tab move to A ends on A's main thread
- [x] A test shows: a session with nothing remembered opens main on Ctrl+Tab
- [x] A test shows: the remembered threads are not written to the persisted
      store state
