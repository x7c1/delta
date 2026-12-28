---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness]
max_refine_rounds: 2
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -A1 "^name = \"field-offset\"$" backend/Cargo.lock | grep -q "^version = \"0\.3\.[67]\"$" && grep -A1 "^name = \"field-offset\"$" backend/Cargo.lock | grep -q "^version = \"0\.3\.8\"$" && grep -q -- "--bypass-lock" frontend/packages/apps/web/playwright.config.ts && grep -q -- "--bypass-lock" frontend/packages/apps/web/e2e-fake/support/server.ts'
assignee: null
branch: task/1229-0510-repair-the-gate-on-main
created_at: 2026-12-28T20:10:50Z
updated_at: 2026-12-28T20:25:35Z
---

# fix(ci): move field-offset off its yanked release, and let the two e2e suites run side by side

## Overview

`field-offset` 0.3.6, which `backend/Cargo.lock` pins, has been yanked from
crates.io (0.3.7 too). `backend/deny.toml` sets `yanked = "deny"`, so CI's
`audit` job (`cargo deny check advisories`) now fails on every pull request
with `error[yanked]: detected yanked crate (try cargo update -p field-offset)`.

Update the lockfile entry to 0.3.8, the current release, with
`cargo update -p field-offset --precise 0.3.8` run in `backend/`, and nothing
else. The crate is a transitive dependency (`cargo tree -i field-offset`
shows the path); no manifest changes. If the update pulls other packages
along, keep only what 0.3.8 requires and say so.

Second, `make -j4 -O check` fails on `main` whenever `check-e2e` and
`check-e2e-fake` start at the same time: Vite 8's dev server refuses a second
dev process for the same project (`vite:command-lock`: "Found another Vite dev
process for this project"), so every fake-mode test fails at startup. Each
suite runs its own dev server on a port of its own, so pass `--bypass-lock`
to both: in `frontend/packages/apps/web/playwright.config.ts` (the mock
suite's `webServer.command`) and in
`frontend/packages/apps/web/e2e-fake/support/server.ts` (the fake suite's
`vite` arguments), each with a short comment saying why. Use exactly this
wording, which the same fix already carries on another branch, so the two
merge without conflict:

- in `playwright.config.ts`, above `command:`:
  `// \`--bypass-lock\`: the fake-mode suite's dev server runs beside this one`
  `// under \`make -j4 check\`, on a port of its own, and Vite refuses a second`
  `// dev process for the same project unless told not to.`
  and the command becomes
  `` `pnpm exec vite --port ${PORT} --strictPort --bypass-lock` ``
- in `server.ts`, after `'127.0.0.1',` in the argument list:
  `// The mock suite's dev server runs beside this one under`
  `` // `make -j4 check`, on a port of its own; Vite refuses a second dev ``
  `// process for the same project unless told not to.`
  `'--bypass-lock',`

The two fixes go in one change because neither alone gives a passing gate:
the lockfile change cannot pass the local gate without the e2e fix, and the
e2e fix cannot pass CI's `audit` without the lockfile change.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `backend/Cargo.lock` pins `field-offset` 0.3.8 and no yanked 0.3.6 or
      0.3.7 (two greps appended to the check).
- [x] The workspace still builds and its tests pass under the new lockfile,
      with the mock and fake e2e suites run side by side (`make -j4 -O check`).
- [x] Both e2e dev servers are started with `--bypass-lock` (two greps
      appended to the check).
