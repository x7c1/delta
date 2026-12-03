---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check && (cd backend && cargo deny check advisories)"
assignee: null
branch: task/1203-2347-bump-pin-project-lite-off-the-yanked-release
created_at: 2026-12-03T14:47:21Z
updated_at: 2026-12-03T14:47:21Z
---

# fix(deps): bump pin-project-lite off the yanked 0.2.17

## Overview

`pin-project-lite` 0.2.17, which the backend lockfile resolves through
`async-broadcast`, `async-channel` and others, was yanked from crates.io.
`cargo deny check advisories` reports a yanked crate as an error, so the
`audit` job fails on every pull request. Update the lockfile to the newest
compatible release with `cargo update -p pin-project-lite` (0.2.19). No
manifest changes.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `cargo deny check advisories` passes in `backend/`.
- [x] `make check` passes.
