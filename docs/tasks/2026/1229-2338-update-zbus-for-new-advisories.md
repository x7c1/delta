---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -A1 "^name = \"zbus\"$" backend/Cargo.lock | grep -qE "^version = \"5\.([0-9]|1[0-8])\.|^version = \"5\.19\.[01]\"$" && ! grep -A1 "^name = \"zvariant\"$" backend/Cargo.lock | grep -qE "^version = \"5\.([0-9]|1[0-4])\.|^version = \"5\.15\.[01]\"$"'
assignee: null
branch: task/1229-2338-update-zbus-for-new-advisories
created_at: 2026-12-29T23:38:00Z
updated_at: 2026-12-30T00:16:07Z
---

# fix(deps): update zbus and zvariant for RUSTSEC-2026-0740 and RUSTSEC-2026-0741

## Overview

CI's `audit` job (`cargo deny check advisories`) now fails on `main` and on
every pull request: two new advisories hit the `zbus` 5 that
`tauri-plugin-single-instance` 2.5.5 pulls into `delta-desktop`.

- RUSTSEC-2026-0740 (`zbus` 5.19.0): one message from a bus peer can use up
  memory, end the connection, or cause a panic. Fixed in `zbus` ^5.19.2.
- RUSTSEC-2026-0741 (`zvariant` 5.15.0): untrusted data can use up memory or
  cause a panic. Fixed in `zvariant` >= 5.15.2 (which `zbus` 5.19.2 brings).

Update `backend/Cargo.lock` so `zbus` is 5.19.2 or later within 5.x and
`zvariant` 5.15.2 or later (`cargo update -p zbus -p zvariant`, with
`zbus_macros` / `zbus_names` / `zvariant_derive` following as needed). Do not
move to `zbus` 6: `tauri-plugin-single-instance` requires 5.

Then review the related ignores in `backend/deny.toml`
(RUSTSEC-2026-0370, -0371, -0372, -0724): drop any the updated versions fix,
and keep the rest with their reasons accurate for the new versions (for
example, the -0724 reason names the zbus version that fixes it). If
`cargo-deny` can be installed (`cargo install cargo-deny --locked`), run
`make audit` (or `cd backend && cargo deny check advisories`) and report the
result; CI's `audit` job is the authority either way.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `backend/Cargo.lock` holds `zbus` 5.19.2 or later and `zvariant`
      5.15.2 or later (the two `grep` gates in `check_command`)
- [x] The workspace, including `delta-desktop`, still builds and its tests
      pass (`make -j4 -O check`)

### Before merge (verified outside the check command)

- [x] `cargo deny check advisories` in `backend/` passes on the development
      machine (it fetches the advisory database, so it is not part of
      `make check`)
