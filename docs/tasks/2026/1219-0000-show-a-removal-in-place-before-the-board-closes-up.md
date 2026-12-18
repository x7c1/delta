---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint && ! grep -rq "BoardGhosts\|useGhosts" frontend/packages/apps/web/src/features/board/'
assignee: null
branch: task/1219-0000-show-a-removal-in-place-before-the-board-closes-up
created_at: 2026-12-18T15:00:29Z
updated_at: 2026-12-18T15:20:10Z
---

# fix(board): show a removal in place before the board closes up

## Overview

The board pane (`frontend/packages/apps/web/src/features/board/`) shows a
removed node or edge as a "ghost" (`ghosts.ts`, `BoardGhosts.tsx`): the next
version is laid out at once without it, and the ghost is drawn over the new
picture where the removed thing used to be. Trying this showed it reads
badly: the moment something is removed, the surviving nodes already move to
close the gap and the arrows vanish for the move, so the reader sees the
board jump before they see what went.

This task changes a removal to happen in two steps: first the removed node or
edge turns into its removal look in place while nothing else moves, then it
leaves and only then is the board laid out again.

It also fixes two smaller faults of the pane found while trying it:

- The pane hides every arrow while nodes glide to new places (`moving` in
  `BoardView.tsx`, `.delta-board--moving` in `board.css`). It does so on
  every new version, also when no node moves (a rename that keeps the size, a
  removal shown in place), so the arrows blink. Layout arithmetic also drifts
  by a fraction of a pixel between runs, which would count as a move.
- An arrow's hover highlight stays for about a second after the pointer
  leaves: the transition that fades the change mark also applies when the
  hover class goes, while the arrowhead's colour comes back at once, so the
  two do not match (`board.css`).

## Specification

Removal in place:

- When a new version of the board removes nodes or edges (a node's removal
  takes the edges touching it), keep them in the laid-out board, at their
  current places, for about two seconds. During that time draw them in the
  removal look the ghost has today (dashed and faded in the danger colour,
  from theme tokens so it reads in every theme), and fade them out over the
  last few hundred milliseconds. Nothing else moves during that time.
- When the time is up, drop them and lay the board out again, keeping the
  previous positions as today.
- What is being removed takes no pointer (no hover, no click), is hidden from
  assistive technology, and carries no `board-node` test id or role the live
  nodes have. It still counts in the layout and in the fit bounds while it is
  shown, since it occupies its place.
- A further version during that time keeps what is already being removed
  until its own time ends, and starts the time for what the new version
  removes. A node or edge that comes back (the same id appears again) stops
  being removed at once and is drawn as live, where it is.
- The first board shown, and switching boards in the picker, remove nothing
  in place.
- With `prefers-reduced-motion`, the removed things show in the removal look
  and go without the fade.
- Remove the ghost drawing (`ghosts.ts`, `BoardGhosts.tsx`) and its styles;
  the removal diff in `changes.ts` stays if the new code uses it.
- The saved layout (`keptLayouts.ts`) and the layout seed must not keep the
  removed nodes after they leave.

Arrows while nodes move:

- Hide the arrows only when a node shown both before and after changes its
  place or size by half a pixel or more. Otherwise keep them visible.
- Delay the change mark by the move time only when something moves.

Hover:

- When the pointer leaves an arrow or its label, its line, arrowhead and
  label return to their unhovered look together and at once; the change
  mark's fade still applies to a mark ending.

Docs:

- Update `docs/guides/boards.md` ("When the board changes") for the removal
  in place, and say in "Reading the board" that an arrow's label sits on a
  stretch of the arrow that no other arrow shares.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Pane tests (fake timers): after a version that removes a node, the
      node is still drawn at its place in the removal look and every other
      node's position is unchanged; after the removal time it is gone and the
      board is laid out without it
- [x] Pane tests: the node being removed is not a `board-node`, is hidden
      from assistive technology, and takes no pointer; a version that brings
      it back during the time draws it as a live node
- [x] Pane tests: the first board shown and a board switch remove nothing in
      place
- [x] Pane tests: a version in which no node moves does not hide the arrows;
      a version that moves a node does
- [x] The ghost modules are gone (`BoardGhosts` and `useGhosts` no longer
      appear under `features/board/`, a grep appended to the check command)

