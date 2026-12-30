---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -rqE "expect\(performance\.now\(\) - [a-z]+\)\.toBeLessThan" frontend/packages/apps/web/src/'
assignee: null
branch: task/1230-0016-fix-tests-that-fail-under-load
created_at: 2026-12-30T00:16:00Z
updated_at: 2026-12-30T00:59:27Z
---

# test: stop tests from failing on a busy machine

## Overview

Under `make -j4 -O check`, while the Rust build and both Playwright suites run
beside the unit tests, several frontend tests have each failed once and then
passed when run on their own. A check that fails on load rather than on the
code it checks gets re-run until it passes, which hides real failures. Fix the
cause of each; do not raise timeouts blindly, and do not skip or disable any
of them.

- **`groupWrap.test.ts`, "is well within a second for 60 nodes in 12 groups"**
  (`frontend/packages/apps/web/src/features/board/groupWrap.test.ts`) asserts
  `performance.now() - start < 1_000` for one layout. Seen at 1,078 ms and
  2,619 ms under load. A wall-clock budget measured on a shared machine is not
  a property of the code. What the test guards is that the layout does not
  blow up with groups; the neighbouring test "does not grow by a run of ELK for
  each group" already guards the growth by comparing runs. Replace the
  absolute wall-clock assertion with a check that does not depend on how busy
  the machine is (for example, a count of the work done, such as ELK runs or
  layout passes, or a ratio against a baseline measured in the same test),
  and keep the `groupFaults` assertion. Look at `backEdges.test.ts`, which
  also times code with `performance.now()`, and apply the same rule if it
  asserts an absolute duration.
- **`BoardPane.groups.test.tsx`** and **`BoardPane.undo.test.tsx`** ("undoes
  the last edit with Ctrl+Z…") each hit vitest's 5-second test timeout once
  under load (the undo test takes about 0.7 s alone). Find what makes them
  slow (for example, waiting on the real ELK layout, or `findBy` queries with
  long default waits) and make them not depend on the machine's speed — by
  replacing a real wait with a controlled one, or by awaiting the specific
  state change instead of a timer. If a test is legitimately heavy, give it
  an explicit, commented timeout sized to its work rather than relying on the
  default.
- Run `pnpm --filter @delta/web test` repeatedly under artificial load (for
  example, alongside a CPU-heavy process or with `--pool=threads
  --poolOptions.threads.maxThreads=1` plus a parallel build) to confirm the
  fixed tests no longer fail; report what was run.

Leave `e2e-fake/ws-reconnect.spec.ts` out of scope unless the cause turns out
to be the same; say so in the report either way.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] No frontend test asserts an absolute wall-clock duration with
      `expect(performance.now() - …).toBeLessThan(…)` (the `grep` gate in
      `check_command`), and the groups layout test still asserts
      `groupFaults` is empty for the 60-node board
- [x] The two board tests no longer rely on the default 5-second timeout for
      work whose length depends on the machine; they pass in `make -j4 -O
      check`
