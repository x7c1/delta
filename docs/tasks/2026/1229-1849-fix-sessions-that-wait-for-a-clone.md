---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1229-1849-fix-sessions-that-wait-for-a-clone
created_at: 2026-12-29T18:49:00Z
updated_at: 2026-12-29T20:23:18Z
---

# fix: close the gaps around sessions that wait for a clone

## Overview

A session started from a repository Delta has no clone of waits while Delta
clones it (`preparing`), then spawns its agent in a worktree of that clone.
Five gaps around that flow are left. Fix all five in this change.

1. **Removing an old session can delete a clone a waiting session is about to
   use.** Delta removes a clone it made once no session uses it
   (`backend/crates/domain/delta-usecase/src/interactor/repository/delta_clone_removal.rs`).
   That check does not count a session's `awaited_repository` (the repository
   a `preparing` session waits for) as a use. Between the clone finishing and
   the launch writing the session row's `repo_root`, removing another session
   of the same repository can therefore delete the fresh clone. Count a
   session that awaits the repository (and one whose clone has finished but
   whose `repo_root` is not written yet) as using the clone, and add a test
   for the window.
2. **Retry drops the sends after the first.** When a waiting session fails
   (the clone or the spawn fails) and the person presses Retry, the new
   session starts with the first send only; any later sends queued on the
   failed session are lost. Carry every send still queued on the failed
   session over to the new one, in order, so nothing the person typed is lost.
   Find the Retry path from the session failure UI
   (`frontend/packages/apps/web/src/features/session-failure/`) and the clone
   job (`backend/crates/domain/delta-usecase/src/interactor/repository/clone_repository/`).
3. **The preparation notice stays on the clone's last stage.** The server does
   not announce the move from `preparing` to `spawning`. The page's notice
   (`frontend/packages/apps/web/src/features/transcript/PreparationNotice.tsx`)
   keeps showing the clone's last progress until the session list is next
   fetched (`spawn_pane_ready` or `session_registered`). Send an event when a
   session leaves `preparing`, and have the page drop the clone's progress
   when it gets one.
4. **A session waiting for the agent-settings confirmation is easy to miss.**
   After the clone, the person is asked to trust the branch's own agent
   settings. The question appears only in the focused session
   (`frontend/packages/apps/web/src/features/workspace/WorkspaceScreen.tsx`).
   Show a mark on the session's row in the navigator (the session list, both
   open and collapsed), the way rows already mark sessions that wait for a
   permission or an answer, so the person sees that this session is waiting
   for them.
5. **Erase everything does not list the clones it removes.** The preview before
   the confirmation (`frontend/packages/apps/web/src/features/settings/`,
   `EraseBlock.tsx`) lists worktrees and branches but not the clones Delta made
   under its home, which erasing also removes. List them as well, from the
   same source the erase itself uses.

Keep the wire contract in step: after changing `delta-wire` types, run
`make gen` and commit the regenerated bindings. Update the user-facing guides
under `docs/guides/` where they describe these behaviours.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A usecase test shows that removing a session does not delete a clone a
      `preparing` session of the same repository awaits, nor one whose clone
      has finished but whose `repo_root` is not written yet
- [x] A test shows that Retry on a failed waiting session starts the new
      session with every send queued on the failed one, in their order
- [x] A test shows the server emits an event when a session leaves
      `preparing`, and a web test shows the preparation notice drops the
      clone's progress on that event without a refetch
- [x] A web test shows a navigator row marked while its session waits for the
      agent-settings confirmation, in the open and the collapsed list
- [x] A web test shows the Erase everything preview listing the Delta clones
      that erasing removes
- [x] The generated wire bindings are up to date (`make gen-check`, part of
      `make check`)
