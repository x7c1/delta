---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/0102-0753-settle-the-preparing-session-close-test
created_at: 2027-01-01T22:53:04Z
updated_at: 2027-01-01T23:57:28Z
---

# test(web): settle the preparing-session Close test under load

## Overview

`frontend/packages/apps/web/src/features/workspace/WorkspaceScreen.preparing.test.tsx`
test "is cancelled by Close, as a starting session is" failed in a
`make -j4 -O check` run on a 4-CPU machine: `await
screen.findByText('This launch was cancelled.')` gave up after its default
wait. In that run the file took 26.5 s for its 9 tests; alone it passes in
about 4 s (three runs out of three).

Measure before changing anything: reproduce the failure under load (a
concurrent `make -j4 -O check`, or the file repeated alongside it), and find
where the time goes — the first render of the workspace, the preparing
session's setup (`startPreparingSession`), the menu, or the wait for the
cancelled notice. Then fix what the measurement points at:

- Do not only raise a timeout. Wait for what the test depends on, or make the
  setup that is not under test cheaper (a warm-up in `beforeAll`, as the
  board tests' `warmUpPane` does, or firing the events the test needs rather
  than typing), so the assertion's own wait covers only the behaviour under
  test.
- Do not reduce what the test checks. If other tests in the same file share
  the slow setup, apply the same fix to them.
- If the cause is in the app (the cancelled notice really appearing late),
  fix the app instead.

Record what was measured in the final report, so the PR can state it.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `make -j4 -O check` passes, and every test in
      `WorkspaceScreen.preparing.test.tsx` still asserts what it did before.

### Before merge (verified outside the check command)

- [x] With the machine loaded by a concurrent `make -j4 -O check`,
      `WorkspaceScreen.preparing.test.tsx` runs at least 10 times in a row
      with no failure; the PR states the load and the count.
