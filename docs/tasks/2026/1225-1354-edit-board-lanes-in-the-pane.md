---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-lanes
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1225-1354-edit-board-lanes-in-the-pane
created_at: 2026-12-25T04:54:22Z
updated_at: 2026-12-25T05:31:46Z
---

# feat(board): add, change and use lanes in the board pane

## Overview

The pane draws a board's lanes as columns, but only the agent can add or
change them, and a node added in the pane lands in no lane even when it is
added inside a column. This task lets a person add, rename, reorder and
remove lanes on the drawing, choose a node's lane, and add nodes to the lane
they are looking at. Everything can be undone like any other edit.

## Specification

All in `frontend/packages/apps/web/src/features/board/`, through the editor
that every other edit in the pane goes through, so writing, refusals, the
undo history and "not marked as the agent's change" come with it.

- Adding a lane: an "Add a lane" tool under "Add a node" in the drawing
  tools, with an icon of its own. A new column appears at the right end with a
  name input open in its header. Nothing is written until the name is
  confirmed (Enter, or leaving the input); Escape, or an empty name, drops it,
  as with a new node.
- Selecting a lane: a click on its header (the name, and the rest of the
  band's top strip) selects it, in place of any selected node or edge. The rest
  of the band stays empty space: panning, clicking and double-clicking it act
  as they do now. A selected lane's header is marked as a selected node is, and
  a toolbar appears by it with move left, move right and remove, each named by
  its tooltip. Move left is disabled on the first lane, move right on the
  last.
- Renaming a lane: double-click its header, or Enter when it is selected. The
  input, its keys and what an empty or unchanged name does are those of a
  node's name.
- Removing a lane: the toolbar's button, or Delete or Backspace when it is
  selected, at once and without asking. Its nodes stay on the board, in no
  lane; one undo brings back the lane, its place and its nodes in it.
- Moving a node to another lane: on a board with lanes, a selected node's
  toolbar has a lane button that opens a menu of the board's lanes, in order,
  and "No lane", with the current one checked. It works with the keyboard
  (arrows, Enter, Escape) and follows the app's existing menus. Choosing the
  current one changes nothing. A board without lanes has no such button.
- Adding nodes: "Add after" puts the new node in the selected node's lane, and
  a double-click on empty space inside a band puts it in that lane; elsewhere,
  and from the add-node tool, it goes in no lane, as now. The draft is drawn
  where it will be.
- Nodes are still not draggable.
- The keys act only while the drawing has the focus, as for nodes and edges.
- Undo and redo, by the existing keys, cover each of these edits.
- Docs: `docs/guides/boards.md` (editing lanes; the sentences saying the pane
  cannot change lanes go away).

Out of scope: dragging a node or a lane, comments on lanes.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Pane tests: a lane is added, renamed, moved left and right and removed,
      each writing the operation it should; Escape and an empty name write
      nothing; the move buttons are disabled at the ends
- [x] Pane tests: a node's lane is changed from the menu with the pointer and
      with the keyboard, and set to none; choosing the current lane writes
      nothing; a board without lanes offers no lane button
- [x] Pane tests: "Add after" and a double-click inside a band add a node in
      that lane, and outside every band in none
- [x] Pane tests: selecting a lane clears a selected node or edge and the
      other way round; Delete, Enter and Escape act on the selected lane, and
      not while an input is open
- [x] Pane tests: each edit is undone and redone, a removed lane coming back
      in its place with its nodes in it
- [x] End-to-end: on a board without lanes, a person adds two lanes and moves
      a node into one of them, and sees the node inside that column
