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
branch: task/0102-1533-name-a-clones-sessions-most-recent-first
created_at: 2027-01-02T06:33:13Z
updated_at: 2027-01-02T06:55:38Z
---

# fix(storage): name a clone's sessions most recent first and in the Remove button's description

## Overview

Settings → Storage lists the clones Delta made, and each clone's row names the
sessions that use it: the first three
(`SHOWN_CLONE_SESSIONS` in
`frontend/packages/apps/web/src/features/settings/storage/DeltaClonesBlock.tsx`),
then "and N more". The server collects them in
`delta_clone_sessions`
(`backend/crates/domain/delta-usecase/src/interactor/repository/delta_clone_removal.rs`)
group by group: the sessions naming the resolved path, then those naming only
the configured path, then those only waiting for the clone, each group most
recently active first. So the three named are not the three most recent
overall: a session that is waiting for the clone, and was the last one used,
can be hidden behind "and N more".

1. Order the sessions most recently active first across the whole list, not
   group by group. Prefer one store query that finds the sessions by either
   path or by the wait and returns them in the store's recency order, over
   concatenating the three lookups; if the store cannot do it in one query,
   sort the merged list by the same recency key the store orders by. Keep each
   session once, and keep marking the waiting ones. Update the doc comment that
   describes the order.
2. When the Remove button is disabled because sessions use the clone, its
   accessible description (`aria-describedby`) today points at the "Cannot be
   removed: …" reason alone. Add the names of the sessions that keep the clone
   to that description, through a visually hidden element listing them (all of
   them, not only the three shown), so a screen reader hears who uses it when
   it reaches the button.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A backend test asserts that a waiting session more recently active than
      the sessions found by path is listed first, and that each session
      appears once.
- [x] A frontend test asserts the disabled Remove button's accessible
      description names the sessions that use the clone.
- [x] `make -j4 -O check` passes.
