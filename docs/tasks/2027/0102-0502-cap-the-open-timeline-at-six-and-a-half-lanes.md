---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -rq "max-h-64" frontend/packages/apps/web/src/features/transcript/'
assignee: null
branch: task/0102-0502-cap-the-open-timeline-at-six-and-a-half-lanes
created_at: 2027-01-01T20:02:17Z
updated_at: 2027-01-01T21:20:00Z
---

# fix(timeline): cap the open Timeline at six and a half lanes

## Overview

The open Timeline (`frontend/packages/apps/web/src/features/transcript/ThreadTimelineOverlay.tsx`)
caps its lane area with Tailwind's `max-h-64` (16 rem, 256 px) on the
`thread-timeline-body` wrapper. A lane row is `LANE_HEIGHT_PX` = 24 px tall
(`TimelineLaneRow.tsx`), so a session with many threads grows the Timeline to
about ten and a half rows and hides too much of the conversation under it.

Cap the lane area at six and a half lane rows instead: `LANE_HEIGHT_PX × 6.5`
(156 px). The half row shows that more lanes follow. Derive the cap from the
lane height rather than writing 156 by hand, so the two cannot drift apart
(export the constant from `TimelineLaneRow.tsx` if needed), and keep it in one
place.

- Do not add space below the lanes. The cap is the lane area: with seven or
  more lanes, exactly half of the seventh row is visible at the bottom edge
  with nothing under it. Account for the wrapper's own padding (`pb-1`) so it
  does not change what is visible, and say in a comment how the cap is made up.
- With six lanes or fewer, the Timeline looks exactly as it does now (it is as
  tall as its rows; nothing scrolls).
- Keep the vertical scroll-follow behaviour (a navigation onto a lane outside
  the visible rows scrolls it into view) and update the comments that name the
  old 16 rem cap (for example in `ThreadTimelineOverlay.scroll-follow.test.tsx`).

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A unit test asserts the lane area's maximum height is six and a half
      lane rows (computed from the lane height constant, not a literal), so a
      change to either is caught.
- [x] `max-h-64` no longer appears under
      `frontend/packages/apps/web/src/features/transcript/` (gate appended to
      `check_command`).
- [x] The existing vertical scroll-follow tests still pass against the new cap.

### Before merge (verified outside the check command)

- [x] In the mock-mode UI (`make mock`) in Chromium via Playwright, with a
      session that has at least eight threads, the open Timeline shows six full
      lane rows and half of the seventh at its bottom edge with no extra space
      below it, and scrolls to the rest; with a session of six threads or fewer
      its height equals its rows. The PR carries the measured heights (a
      screenshot is optional).
