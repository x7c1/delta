---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check"
assignee: null
branch: task/1202-0847-test-scroll-to-the-session-ctrl-tab-moves-to
created_at: 2026-12-01T23:45:06Z
updated_at: 2026-12-02T01:05:31Z
---

# test(web): check that Ctrl+Tab scrolls the list to the session it moves to

## Overview

In the desktop shell, Ctrl+Tab / Ctrl+Shift+Tab focus the next / previous
session and bring its card into view
(`frontend/packages/apps/web/src/features/navigator/useSessionSwitchShortcut.ts`
calls `scrollToIndex(ids.indexOf(target))`). No test checks the scroll: the
session-switch tests
(`frontend/packages/apps/web/src/features/navigator/NavigatorPane.session-switch.test.tsx`)
assert the focus only, so a regression that moves focus to a card outside the
viewport without scrolling would pass.

jsdom does not lay out the virtualized list, so assert the call rather than the
pixels: the hook calls `scrollToIndex` with the index of the target in the
ordered ids, once per move, and does not call it when the key goes nowhere (at
either end of the list, or in an empty list). Test the hook directly with a
spy `scrollToIndex`, and add a check at the `NavigatorPane` level that the
pane wires the hook to the virtualizer's scroll (for example by spying on the
virtualizer's `scrollToIndex`, or another seam the pane already has) so that a
pane that stops passing the scroll is caught too. Do not change production
behaviour; a small seam for the test is fine if the pane offers none.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A hook test: Ctrl+Tab from a middle row calls `scrollToIndex` once with
      the next row's index; Ctrl+Shift+Tab with the previous row's index.
- [x] A hook test: at the last row Ctrl+Tab, at the first row Ctrl+Shift+Tab,
      and in an empty list, `scrollToIndex` is not called.
- [x] A hook test: with no focused session, Ctrl+Tab scrolls to index 0.
- [x] A `NavigatorPane` test in the desktop shell shows that a Ctrl+Tab move
      reaches the list's scroll with the target row's index.
