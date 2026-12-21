---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1221-0605-mark-open-threads-by-badge-and-iconify-board-toolbar
created_at: 2026-12-21T06:05:47Z
updated_at: 2026-12-21T06:44:26Z
---

# feat(board): mark an open thread by its badge and turn the board toolbar into icons

## Overview

All paths below are under `frontend/packages/apps/web/src/features/board/`.

### Mark the item whose threads are open by its badge, not by the selection look

`BoardView.tsx` draws the editor's selection (`selected`) and the item the
comment drawer is open on (`comments.shown`) with the same
`delta-board-selected` look (lines around 240 and 301). The two states are
independent, so with node A's threads open, clicking node B shows two selection
frames and the reader cannot tell which one the drawer is about and which one
the toolbar acts on.

- Keep the selection and the drawer's target independent: A's threads stay
  shown while B is selected. Do not merge them into one selection.
- Use the whole-item highlight (`delta-board-selected`) for the selection
  only. Show the item the drawer is open on by emphasising its comment badge
  instead.
- Replace the number on the badge (`CommentBadge.tsx`) with a thread icon.
  The number is the sum of comments over all the item's threads
  (`commentBadges` in `comments.ts`) and helps no decision; unread and
  awaiting are already told by the badge's colour. Keep the count in the
  `title` and `aria-label` (`badgeLabel`).
- Draw "open" with a means other than the state colours (unread is the accent
  fill, awaiting the accent border) — an outer ring, a larger size, or similar
  — so that awaiting and open, which overlap for long, stay distinguishable
  when both hold. Expose it as a data attribute (e.g. `data-open`) so tests can
  assert it.
- When the drawer is opened on a node or edge that has no thread yet (from the
  toolbar's thread button, to start writing), show the icon badge in its open
  look on that item for as long as the drawer stays open, so the drawing tells
  what is being written about. It disappears when the drawer closes.

### Turn the node and edge toolbars into icons, and drop the buttons double-click already covers

`BoardToolbar.tsx` renders every action as a text button (node: Add after /
Rename / Note / Comment / Remove; edge: Label / Comment / Remove).

- Node toolbar becomes: `+` (Add after), `Note` (stays text), the thread
  icon, `×` (Remove). Edge toolbar becomes: the thread icon, `×` (Remove).
- Remove the Rename and Label buttons and their `onRename` / `onLabel` wiring
  in `BoardView.tsx`. Renaming a node and labelling an edge stay available by
  double-click and by Enter on the selected item, including an edge that has no
  label yet; make sure both paths work and are tested.
- The thread button uses the same thread icon as the badge, so "this opens the
  threads" reads the same on the drawing and in the toolbar. Its behaviour
  (opening the drawer on the item) is unchanged.
- Remove is an `×` in the danger colour (not a trash can: nothing is kept to be
  taken out later, and it is not "close").
- Every icon button has its current name as tooltip (`title`) and
  `aria-label`: "Add after", "Threads", "Remove".
- Draw the icons as inline SVG components, as the existing icons do (see
  `../transcript/TimelineIcons.tsx`); add no icon library.
- In `BoardCommentDrawer.tsx`, replace the visible "Node" / "Arrow" word before
  the item's name (around line 60) with the same thread icon. Keep "Node" /
  "Arrow" as visually hidden text for assistive technology. An edge's name is
  already `A → B (label)` (`itemName` in `comments.ts`), so the two stay
  distinguishable without the word.

Update the tests that find these buttons by their names
(`BoardPane.edit.test.tsx`, `BoardPane.edges.test.tsx`,
`BoardPane.comments.test.tsx`, and any Playwright spec that clicks them) to the
new accessible names, and keep their coverage.

Guard: the comment drawer's behaviour, the badge's three state colours, and
which items carry a badge stay as they are; only how the badge and the toolbar
are drawn changes.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test opens node A's threads, then selects node B, and asserts that only
  B carries the selection look and that A's badge is in the open look.
- [x] A test asserts the badge shows no number and that its `aria-label` /
  `title` still state the count and state.
- [x] A test opens the drawer from the toolbar's thread button on a node and on
  an edge that have no thread, asserts an open-look badge appears on that item,
  and that it is gone once the drawer is closed.
- [x] Tests assert the node toolbar holds exactly Add after, Note, Threads and
  Remove, and the edge toolbar exactly Threads and Remove, found by accessible
  name, with no Rename or Label button.
- [x] Tests rename a node and label an unlabelled edge by double-click and by
  Enter.
- [x] A test asserts the drawer's heading has no visible "Node" / "Arrow" word
  but still exposes it to assistive technology.
- [x] `make check` passes.
