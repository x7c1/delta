---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-groups
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1227-1025-draw-board-groups-as-frames
created_at: 2026-12-27T01:25:11Z
updated_at: 2026-12-27T01:52:26Z
---

# feat(board): draw a board's groups as frames

## Overview

A board can say what is inside what with groups, but the pane draws it as if
it had none. This task lays such a board out so that each group is a frame
around what it holds, and draws the frames with their names. An infrastructure
diagram (subnets in a VPC) or a module diagram can then be read by its
structure. A board without groups looks exactly as before.

## Specification

Everything is in `frontend/packages/apps/web/src/features/board/`.

### Layout

`layout` keeps its boundary: it takes a board and sizes and returns positions,
nothing outside it computes any, and `layout.ts` stays the only importer of
ELK besides the worker. Add the layout of groups as modules of its own.

- **A board with no groups takes the path it takes today**, with or without
  lanes, with the same result.
- Otherwise ELK lays the nested groups out in one run
  (`elk.hierarchyHandling: INCLUDE_CHILDREN`), each group with padding for its
  name at the top, and with the room for edge labels a board with lanes gets.
- **Edges that lead back between frames are turned round before ELK sees them**
  and their routes turned back after. `ALB → App` and `App → NAT` make no
  cycle of nodes, but do make one of the frames `public` and `private`; ELK
  would then pick the wrong frame to go on top and lead the other edges far
  around. For each group, and for the board itself, take what is directly in
  it, and each edge as one between the two of those its ends are in. Choose
  the order of them with the fewest edges pointing back; of such orders, the
  one closest to the order in which a reader meets them, walking the edges
  breadth first from the nodes nothing points at, in the board's order.
  Exactly the edges pointing back in that order are turned.
  - The best order is found by dynamic programming over sets, with bit masks,
    for up to 14 members in one group. That is a few milliseconds; it runs on
    the page's own thread, so it must not grow beyond that. Past 14, turn the
    edges that close a cycle in a depth-first walk instead.
- **Lanes of one group make one grid**, and so do the lanes in no group. Each
  grid is laid out as today's lanes are (`layoutUncrossedGrid`), and stands in
  its group, or outside them all, as one node with a fixed port for each edge
  that crosses its border. Steps are counted, and lanes ordered and aligned,
  within one grid only.
- Ids are unique only within their kind: a node, a lane, a group and an edge
  may all be called `vpc`. Keep them apart in the graph handed to ELK.
- An empty group is a frame of a smallest size, wide enough for its name.
- A frame is at least as wide as its name needs, up to the limit a lane's name
  has; a longer name is cut short with an ellipsis.
- The small jogs at the ends of routes are straightened where that puts no
  route on another, as around a grid of lanes today.
- **The name stands at the left of the strip at its frame's top, unless an edge
  runs down through it there; then it goes to the first place to the right that
  no edge crosses.** Edges enter most frames through that strip, so a fixed
  place would be crossed on almost every board. When there is no such place it
  stays at the left, drawn over the edge on the frame's own background.
- `placeLabels` keeps edge labels off the names, as it keeps them off one
  another: when every place is taken, a label may still cover one.
- The result is deterministic.
- `BoardLayout` also gives each group's frame, and where its name goes, by
  group id. The drawing's bounds take the frames in, and shifting a layout
  moves them. A kept layout still holds node rectangles only; `LAYOUT_ENGINE`
  gets a new name, since the pictures differ.

### Drawing

- Each group is a dashed frame behind the edges and the nodes, an inner frame
  in front of the one around it, and the bands of lanes in front of the frame
  they are in. Its name is at the top, in the type of a lane's. Frames are
  told apart from lanes at a glance, and from the drawing's background, in
  every theme.
- An edge label, and whatever else covers a line with the background colour,
  uses the colour of the innermost frame or band it lies on, so that no patch
  of another colour shows.
- Neither a frame nor its name takes the pointer: clicking, double-clicking and
  panning on one act as on empty space.
- While nodes glide to a new layout the frames move with them, as lanes do;
  with reduced motion they jump.
- A group is announced to assistive technology by its name.
- A removed node shown in place for a moment keeps its group; a group that was
  removed goes at once, and what was in it is laid out without it. (Lanes do
  this today, and `removals.ts` already treats both alike.)
- Badges of threads on groups, selecting a group, and any way to add or change
  one stay out of the pane.

### Docs

`docs/guides/boards.md`: what a group is, and how a board with groups is laid
out and read, lanes in groups included. "Move left" and "Move right" work
among the lanes of one group, and so do "first" and "last"; a removed lane
leaves its nodes in the group it was in. `docs/guides/api/boards.md`: the
engine name in its example of a kept layout, which is out of date.

Out of scope: any control in the pane; `delta-board` commands and output; the
skill; an edge that ends at a group; a group inside a lane; the layout of
boards without groups.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Layout tests, on each of these boards: an infrastructure diagram with
      two subnets in a VPC, nodes outside it, and an edge from the lower
      subnet back to the upper; a module diagram with groups two deep; a group
      holding lanes with edges to and from nodes outside it, beside an empty
      group and an empty lane; two groups that each hold lanes, with edges both
      ways between them; and lanes in no group beside a group. On every one,
      each node, lane and group lies within what it is in and overlaps nothing
      it is not in; no edge crosses a node that is not its end; no two edges
      overlap away from a shared end; every run of an edge is horizontal or
      vertical, and each edge starts and ends on its nodes; no label covers a
      node
- [x] Layout tests: on the infrastructure diagram, the node nothing points at
      is on top, the upper subnet is above the lower one, and the edge that
      leads back goes up
- [x] Layout tests: no edge crosses a group's name on a board where one would
      with the name at the left; no edge label covers a group's name on those
      boards
- [x] Layout tests: a node, a lane, a group and an edge that share an id are
      each placed; two runs give the same result; an empty group, and one with
      a name wider than what it holds, are as wide as the name needs, up to
      the limit
- [x] Layout tests: a board without groups is laid out as before, with lanes
      and without
- [x] Tests of the choice of edges to turn: the fewest are turned, ties go to
      the order the reader meets, no cycle is left at any level, also past 14
      members, and 14 members with 40 edges stay within the time given above
      with room for a slow machine
- [x] View tests: each group is drawn with its name, inner frames in front of
      outer ones, behind the nodes; a double-click on a frame or its name adds
      a node, as one on empty space does; a removed group goes while a node
      removed with it is still shown
- [x] End-to-end: a board with a group in another, one of them holding lanes,
      shows each frame around what it holds
