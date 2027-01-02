---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/0102-1503-keep-the-chosen-branch-mode-across-remounts
created_at: 2027-01-02T06:03:21Z
updated_at: 2027-01-02T06:32:38Z
---

# fix(composer): keep "New branch from it" chosen across a remount of the worktree options

## Overview

In the new session's worktree options
(`frontend/packages/apps/web/src/features/composer/WorktreeOptions.tsx`), the
use-vs-new mode the person chooses before a branch is picked (while the start
point is `head` or `pending_remote_branch`) lives in the selector's local
state (`chosenMode`). When the composer is left and come back to, the
selector remounts and the choice is forgotten: the control shows the default
("Use this branch") again. What is shown and what a pick applies stay
consistent, but the person's choice is lost.

Hold the chosen mode in `composerStore`
(`frontend/packages/apps/web/src/store/composerStore.ts`) next to
`newSessionWorktreeStartPoint`, instead of in local state, so that it
survives a remount of the selector. Reset it wherever the store resets the
start point to `DEFAULT_WORKTREE_START_POINT` today (the worktree toggle
switched off, a new workdir, and the other resets there), so a fresh start
still shows the default. Once a branch is picked, `startPoint.kind` keeps
carrying the mode as it does now. Update the comments that explain why local
state was enough.

States to cover with tests:

- no branch picked, choose "New branch from it", unmount and remount the
  worktree options (as leaving and coming back to the composer does) → still
  shown selected; picking a branch then starts a `remote_branch` start point
- the start point is reset by the store (toggle off, another workdir) → the
  chosen mode is back to the default
- the existing states in `WorktreeOptions.test.tsx` keep passing unchanged

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Component tests cover the remount case above.
- [x] Store tests cover holding and resetting the chosen mode.
- [x] `make -j4 -O check` passes.
