---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-groups
perspectives: [completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1229-0302-open-comments-on-click-and-mark-names-on-hover
created_at: 2026-12-28T18:02:58Z
updated_at: 2026-12-28T19:43:37Z
---

# feat(board): open a thing's comments when it is clicked, and mark a frame when its name is pointed at

## Overview

On the board, selection and the comments panel moved separately: clicking a
node, an edge, or the name of a lane or a group selected it, but left the
comments panel on whatever it had been opened for. Using it, that was hard to
follow, so the two are now kept together. Most of this is already written on
the branch `task/board-click-opens-comments` (two commits on top of
`feat/board-groups`: `2add6d5` "open a thing's comments when it is clicked" and
`d7ed9d6` "keep a selected node's arrows marked, and let the toolbar go"). This
task takes those two commits in, finishes what is missing, and makes the whole
gate pass.

Start by bringing the branch's changes into the working tree without
committing them:

```sh
git diff origin/feat/board-groups origin/task/board-click-opens-comments | git apply --index
```

Then continue from that tree. Everything below is in
`frontend/packages/apps/web/src/features/board/` unless a path says otherwise.

## Specification

The behaviour, common to nodes, edges, lanes and groups (for lanes and groups
it is the click on the name). All of it except the last two bullets of
"Hover" is already implemented on the branch; keep it as it is unless a test
shows it wrong.

- **Click** — selects, and 0.3 s later opens that thing's comments panel,
  switching it over if it was open for another thing. The delay keeps the
  second press of a double click from landing in the panel, or missing
  because the drawing moved. Focus stays on the drawing, so Delete and other
  keys act on it.
- **Click on empty space, Escape over the drawing** — clears the selection and
  closes the panel.
- **Double click** — starts editing only.
- **A badge, the toolbar's "Threads", a link in the conversation** — open the
  panel, select the thing, and focus the input.
- **`×`, Escape inside the panel, clicking the badge again** — close the panel
  only; the selection stays.
- **An unsent comment** — kept per thing until the page is reloaded.
- **A selected lane** — shown by the frame of the whole lane, not by a frame
  around its name.
- **Edges of the selected node** — the pointer-hover highlight stays while the
  node is selected.
- **Toolbar** — hidden one second after the pointer has left both the selected
  thing and the toolbar, shown again when the thing is pointed at again; not
  hidden while its menu is open; still reachable by keyboard while hidden.

### Hover (the part still to implement)

- **Pointing at the name of a lane or a group marks that lane's or group's
  frame at once**, before any click, as pointing at a node or an edge already
  does, so the reader sees what a click would select. The mark has the same
  strength as a hovered node: the same light outline as a selected one.
  Pointing at the empty space inside a frame marks nothing.
- The name strip of a lane is inside the lane's frame element
  (`LaneBands.tsx`); a group's name and its frame are separate elements
  (`GroupFrames.tsx`), so the group's hover state has to reach the frame from
  its name.
- The darker frame of the thing whose comments are open, and the dashed frame
  of a thing being added, do not change when it is pointed at.
- The mark comes and goes at once, with no fade.
- Write it in `docs/guides/boards.md` beside the rest of the click behaviour.

### Loose ends left on the branch

1. The first commit passed the board's unit tests and e2e. The second (edge
   highlight and toolbar) has only been type-checked and linted: run its tests.
2. The toolbar test in the e2e `board-click-comments.spec.ts` failed once.
   The fetch stub in `putInLane` read a response with no body as JSON; that
   was fixed but not run since. Run it and make it reliable.
3. In `BoardPane.groups.test.tsx`, "drops a removed group at once, …" failed
   once in a full run after the e2e suites ran beside it; alone it passed
   three times. The suspicion is that the 2 s for which a removed node stays
   was exceeded on a loaded machine, but that is not confirmed. Confirm the
   failure is not caused by this change, and if the test depends on wall-clock
   time, make it independent of it (fake timers or waiting on the condition),
   without weakening what it asserts.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Unit tests cover click-then-open after the delay, click on empty space
      clearing both, the badge/Threads opening with focus in the input, and
      `×`/Escape-in-panel closing only the panel, for at least nodes and one
      of lanes or groups.
- [x] Unit tests show that pointing at a lane's name marks the lane's frame,
      pointing at a group's name marks the group's frame, pointing at the
      empty space in either frame marks nothing, and leaving the name removes
      the mark.
- [x] A unit test shows that the frame of a thing whose comments are open
      keeps its darker outline while its name is pointed at.
- [x] The e2e `board-click-comments.spec.ts`, including its toolbar test, and
      `BoardPane.groups.test.tsx` pass under `make -j4 -O check`, with no test
      skipped or disabled.
- [x] `docs/guides/boards.md` describes the hover mark on lane and group names.

## Out of scope

- Anything about how many items can be selected at once (there is no
  multiple selection).
- The timings (0.3 s, 1 s) themselves: they are as decided, and a person will
  try them in dev before this branch goes to `main`.
