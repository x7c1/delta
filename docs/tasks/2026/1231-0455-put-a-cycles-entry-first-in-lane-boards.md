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
branch: task/1231-0455-put-a-cycles-entry-first-in-lane-boards
created_at: 2026-12-30T19:54:35Z
updated_at: 2026-12-30T20:43:54Z
---

# fix(board): put a cycle's entry at the top in boards with lanes too

## Overview

A diagram whose edges run `Internet → ALB → App → NAT → Internet` should
have Internet, where the diagram starts, at the top. A previous change made
that hold for boards with neither lanes nor groups (`cycleEntries.ts` in
`frontend/packages/apps/web/src/features/board/` decides a cycle's entry, and
the plain layout puts it in the first layer). Boards with lanes still get it
wrong, reproduced with `layout` on current main:

| Board | Order from the top |
|---|---|
| every box in a lane, edges written from the entry onward | Internet, ALB, App, NAT (correct) |
| every box in a lane, `NAT → Internet` written first or third | NAT, Internet, ALB, App |
| only Internet outside the lanes (any edge order) | ALB, App, NAT, Internet |

1. **An edge back written before the others makes the wrong box the entry.**
   `withoutStepsBack` in `laneSteps.ts` walks the edges in the order they are
   written and treats the edge that closes a cycle as the edge back. Decide the
   entry with `cycleEntries.ts` (the same rule the plain layout uses), and
   treat the cycle's edge *into the entry* as the edge back, so the edge order
   no longer matters.
2. **An entry outside the lanes can be placed below them.** `laneLayout.ts`
   hands ELK the lane grid as one box, after the boxes outside the lanes.
   Decide the entry from the whole board's boxes and edges; when it is a box
   outside the lanes, put it in the first layer (above the grid in a top-down
   board).

After the fix, Internet comes first in every row of the table. Boards without
a cycle, and boards whose edges are written from the entry onward, are laid
out exactly as today, which the existing layout tests pin. If the change
alters what a stored layout means, bump `LAYOUT_ENGINE` in `layout.ts` so old
saved layouts are not reused.

Also check boards with **groups** under the same conditions (a cycle whose
edge back is written first; an entry outside a group). If they break the same
way, fix them in this change when the fix is the same rule; if it would be a
larger change, leave groups as they are and say so in the work report (with
what was observed), so it can be recorded as follow-up work.

**Nested groups break too.** A board whose boxes sit in nested groups —
groups `vpc`, `vpc/public`, `vpc/private`; boxes `public/internet`,
`public/alb`, `private/app`, `public/nat`; the same cycle — lays NAT out above
Internet whatever the edge order (y: internet 208, alb 304, app 462, nat 72),
while a single group puts Internet first. `backEdges.ts` picks edges back per
frame level, so `app → nat` (private → public) is reversed and NAT looks like
the start to ELK, while `nat → internet` inside `public` is not a cycle at that
level. Apply the same rule there: treat the cycle's edge into the entry
`cycleEntries` decides (over the whole board) as the edge back, in
`backEdges.ts` and/or `groupLayout.ts`, so nested-group boards put the entry
first too, and boards with one group or no cycle come out as today.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A lane layout test lays out the cycle with every box in a lane and
      `NAT → Internet` written first, and again written third, and shows
      Internet above ALB, App and NAT in both
- [x] A lane layout test lays out the cycle with Internet outside the lanes
      and shows Internet above every box in the lanes
- [x] A group layout test lays out the cycle in nested groups (as above),
      with the edge back written last and first, and shows Internet above
      ALB, App and NAT in both
- [x] The existing layout, lane layout and group layout tests pass unchanged,
      so boards without a cycle and boards written from the entry onward come
      out as before
