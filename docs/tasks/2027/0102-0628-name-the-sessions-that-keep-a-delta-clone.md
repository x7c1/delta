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
branch: task/0102-0628-name-the-sessions-that-keep-a-delta-clone
created_at: 2027-01-01T21:28:02Z
updated_at: 2027-01-01T22:22:29Z
---

# feat(storage): name the sessions that keep a Delta clone from being removed

## Overview

Settings → Storage lists Delta's own clones
(`frontend/packages/apps/web/src/features/settings/storage/DeltaClonesBlock.tsx`,
fed by `GET /api/storage/delta-clones`). A clone a session uses cannot be
removed, and the row only says "a listed session uses it": it does not say
which session, nor that a closed session counts too.

- Carry, for each clone in `GET /api/storage/delta-clones`, the sessions that
  use it: each with its name, and whether it is closed or waiting for the
  clone. Show them in the row. When there are many, show a few and the number
  of the rest.
- The set shown must be exactly what decides that the clone is in use:
  derive both from the same check (`dir_used_by_session` and
  `repository_awaited_by_session`), so the row can never name a different set
  of sessions than the one blocking removal.
- Update the wire types (`make gen`), the mock handlers, and
  `docs/guides/api/settings.md` for the new field.

Also fix the API guide: `POST /api/storage/erase` can keep a clone with the
reason `in_use_by_another_session` (when removing a session failed and it was
left behind), but `docs/guides/api/settings.md` limits the reasons to the
values of `erase_kept_reason`. The list endpoint's `erase_kept_reason` still
never returns it, so document the two separately.

States to cover with tests:

- a clone used by no session → removable, no sessions listed
- used by an open session → that session listed
- used by a closed session → listed and marked closed
- awaited by a session waiting for the clone → listed and marked waiting
- used by more sessions than the row shows → the first few and the count of
  the rest

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A server test asserts `GET /api/storage/delta-clones` lists the using
      sessions for each state in the Overview, and that the sessions listed are
      those the in-use check finds.
- [x] A frontend test asserts the row names the sessions, marks closed and
      waiting ones, and collapses a long list to a few plus the rest's count.
- [x] The generated wire bindings are fresh (`make gen-check`, part of
      `make check`).

### Before merge (verified outside the check command)

- [x] `docs/guides/api/settings.md` describes the new field and separates the
      reasons `POST /api/storage/erase` can return from those the list returns
      (reading the diff confirms it).
