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
branch: task/0102-0723-choose-new-branch-before-a-branch-is-picked
created_at: 2027-01-01T22:23:03Z
updated_at: 2027-01-02T00:42:38Z
---

# fix(composer): let "New branch from it" be chosen before a branch is picked

## Overview

In the new session's worktree options
(`frontend/packages/apps/web/src/features/composer/WorktreeOptions.tsx`), the
choice between "Use this branch" and "New branch from it" is derived from the
start point (`mode`), and `selectMode` re-emits the selected branch under the
new mode. While no branch is picked yet (the start point is `head` or
`pending_remote_branch`), `branchName` is `null` and the click is dropped, so
the control stays on "Use this branch".

Remember the mode the person chose even while no branch is picked, show it as
selected, and apply it when a branch is picked (from the default branch choice
or from "Other"'s picker). Keep today's default ("Use this branch") when the
person has not chosen. HEAD stays new-branch-only as it is.

States to cover with tests:

- no branch picked, choose "New branch from it" → shown selected; picking a
  branch then starts a `remote_branch` start point
- no branch picked, nothing chosen → picking a branch starts
  `use_remote_branch` (unchanged)
- a branch picked, switch the mode → re-emitted under the new mode (unchanged)
- switching between the default branch and "Other" → the chosen mode is kept
- HEAD chosen → new branch only (unchanged)

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Component tests cover each state listed in the Overview.
