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
branch: task/1216-0457-bump-serde-and-serde-json-for-audit
created_at: 2026-12-16T04:57:23Z
updated_at: 2026-12-16T05:14:54Z
---

# fix(deps): bump serde off the yanked release and serde_json past its advisories

## Overview

The `audit` job fails on every pull request, including the open dependency
updates. Two causes, both in `backend/Cargo.lock`:

- `serde` 1.0.229, together with `serde_core` and `serde_derive` 1.0.229,
  was yanked from crates.io. `cargo deny check advisories` reports a yanked
  crate as an error.
- `serde_json` 1.0.154 is affected by RUSTSEC-2026-0649, RUSTSEC-2026-0650
  and RUSTSEC-2026-0659, which are patched in 1.0.157.

Update the lockfile with `cargo update -p serde -p serde_core -p serde_derive
-p serde_json` (serde 1.0.230, serde_json 1.0.157). No manifest changes, and
no other crate should move. If `cargo deny check advisories` still reports
anything after the update, fix only what blocks it in the lockfile and name it
in the PR description.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `cargo deny check advisories` passes in `backend/`.
- [x] `make check` passes.
- [x] Only `backend/Cargo.lock` (and this task file) change.
