---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -rq "permission-mode-auto" backend/crates/gateway/claude-agent/src/launch_option_catalog.rs'
assignee: null
branch: task/0102-0942-stop-shipping-permission-mode-auto
created_at: 2027-01-02T00:42:59Z
updated_at: 2027-01-02T01:12:45Z
---

# fix(launch-options): stop shipping "Permission mode: auto"

## Overview

Delta ships a catalog of launch options for Claude
(`CLAUDE_LAUNCH_OPTION_CATALOG` in
`backend/crates/gateway/claude-agent/src/launch_option_catalog.rs`). One row,
`claude:permission-mode-auto` ("Permission mode: auto",
`--permission-mode auto`), is no longer needed: current Claude Code runs in
that mode by default.

Remove it from the catalog, and clean up what existing installations hold:

- the row a database already has for that catalog key,
- a setting that made it the default, and any record of it being chosen (for
  a session, a template, or wherever launch options are referenced),

following `docs/guides/compatibility.md` for how a change to stored data is
made (a migration step when data must change in place). Find how catalog rows
reach the database (`delta-bootstrap` `launch_option_catalog.rs`, the
`launch_option` migrations in `delta-sqlite`) before choosing where the
clean-up runs.

Do not touch launch options the person registered themselves, including their
own `--permission-mode` rows: only the row that came from the catalog key goes.

States to cover with tests:

- a fresh database → no such row
- an existing database with the shipped row → the row is gone
- that row set as the default → the default no longer refers to it, and the
  app falls back as it does when no default is set
- that row chosen for an existing session or template → the reference is
  removed and the session or template still loads
- a user-registered `--permission-mode` row → kept, with its references

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `claude:permission-mode-auto` is gone from the catalog (gate appended to
      `check_command`).
- [x] Tests cover each state listed in the Overview.
