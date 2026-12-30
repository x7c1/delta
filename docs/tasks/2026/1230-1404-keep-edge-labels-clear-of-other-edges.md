---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1230-1404-keep-edge-labels-clear-of-other-edges
created_at: 2026-12-30T14:04:55Z
updated_at: 2026-12-30T15:10:59Z
---

# fix(board): keep an edge's label from hiding another edge or running into another label

## Overview

On a board with lanes, the labels of edges that leave one box are hard to
read. Everything named here is in
`frontend/packages/apps/web/src/features/board/`. Two faults show:

1. **A label hides the edge beside it.** Edges that leave one box start 14px
   apart (`END_SPREAD` in `laneLinks.ts`), so a label centred on one of them
   lies over the next. No line is drawn under a label (`LabelGaps.tsx`), so
   the other edge loses its corner and no longer seems to leave the box.
2. **Two labels read as one sentence.** Two edges run straight down to two
   boxes side by side, and their labels meet with no space between them.
   `placeInRows` in `laneCells.ts` keeps room between the boxes for the wider
   of the two labels only, and `LABEL_GAP` in `edgeLabels.ts` lets labels come
   within 2px of each other.

Both come from `placeLabels` in `edgeLabels.ts`: a label is always centred on
its line, and when no such place is free, `leastBad` puts it over whatever is
there. Often there is free space right beside the line. Change where a label
goes to this order:

1. **On its line**, as today, wherever a good place is free. A label that has
   a good place today stays there, unless it is too close to another label.
2. **Beside its line**, when there is none: left or right of a part that runs
   down, above or below a part that runs across, close to its own line. Use a
   side only where it stays plain which edge the label is of: it covers no
   edge, box, group name or label, and every other edge's line and every
   other label is clearly farther from it than its own line is. A label
   beside a line that another line could claim is no better than today's.
   Since labels are placed one by one, one placed early must not take the
   only place a later one has when it has another itself.
3. **In room made for it**, when neither side is free. The case is the middle
   of three edges that leave one box, with a labelled edge turning off on
   either side: both sides of the middle line are taken. Make the gap between
   the two rows higher (`placeRows` in `laneRows.ts`), so the outer edges turn
   off first and the label goes on the middle line below their turns, with
   its own line seen on both sides of it. Do not widen the board for this.

`leastBad` stays as the last resort, for boards too dense for any of these.

Keep at least 12px between two labels side by side, so they do not read as one
text.

What must hold besides:

- A gap grows only where a label needs it. A lane board whose labels all have
  a place on or beside their lines is laid out exactly as before: the same
  boxes and the same routes.
- `placeLabels` also serves boards without lanes and boards with groups, so
  the order above applies there too. Room is made (step 3) on lane grids only;
  making more room on boards ELK lays out is out of scope.
- The label's box is also what a click, a hover, the comment badge and the
  inline input use. All of them must work for a label beside its line, and
  `LabelGaps` must not cut the label's own line where the label does not lie
  on it.
- If saved layouts of the previous version would keep the old picture, bump
  `LAYOUT_ENGINE` in `layout.ts`.
- Update the comments that say a label is centred on its route, and the user
  guide `docs/guides/boards.md` if it describes where labels go.

The full check also showed a fault in the board e2e specs, fixed here with it:
`waitForBoard` in `e2e/support/board.ts` allows a board 30 seconds to be drawn,
but the whole test has 30 seconds too, so on a loaded machine the test ended
before the allowance did.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test lays out a lane board where a box has two labelled edges, one
      straight down and one turning off to another lane, with a label wider
      than the 14px between them: neither label covers the other edge
- [x] A test lays out a lane board where a box leads straight down to two
      boxes side by side, with labels that do not both fit between the lines:
      the labels are at least 12px apart and cover no edge
- [x] A test lays out a lane board where a box has three labelled edges, the
      outer two turning off to either side: the middle label covers neither,
      lies on its own line, and has that line on both sides of it
- [x] Tests of `placeLabels` pin the order: a free place on the line wins over
      one beside it, a place beside it is taken only when every other line and
      label is farther from the label than its own line, and labels keep 12px
      apart side by side
- [x] A test shows that a lane board whose labels all have a place on or
      beside their lines gets the boxes and routes it got before
- [x] A test over a fixed set of generated lane boards shows that no label
      covers another edge or another label in more boards than an explicit,
      justified limit, which is lower than what the code before this change
      gives on the same set
- [x] A test shows the line of an edge is drawn whole past a label beside it,
      and that clicking such a label selects its edge

### Before merge (verified outside the check command)

- [x] On the two boards the faults were seen on, laid out by this branch, no
      label covers another edge, a box or another label
- [x] The labels of those boards, drawn in the running app, read plainly as
      belonging to their edges — needs a person: whether a label beside a line
      reads as that line's is a matter of the eye
