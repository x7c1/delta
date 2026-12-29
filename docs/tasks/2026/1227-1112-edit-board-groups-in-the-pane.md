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
branch: task/1227-1112-edit-board-groups-in-the-pane
created_at: 2026-12-27T02:12:14Z
updated_at: 2026-12-27T02:48:00Z
---

# feat(board): edit a board's groups in the pane

## Overview

The pane draws a board's groups as frames, but only the agent can add or
change them, and a node added inside a frame lands outside it. This task lets
a person add, rename, nest and remove groups on the drawing, choose which lane
or group a node is in and which group a lane is in, add nodes where they are
looking, and comment on a group. Everything can be undone like any other edit.

## Specification

All in `frontend/packages/apps/web/src/features/board/` unless said otherwise,
through the editor that every other edit in the pane goes through. Lanes are
edited the same way; follow them wherever this says nothing.

- **Adding a group**: an "Add a group" tool under "Add a lane", with an icon of
  its own. An empty frame, in no group, appears with a name input open.
  Nothing is written until the name is confirmed; Escape, or an empty name,
  drops it.
- **Selecting a group**: a click on its name, in place of any other selection.
  The rest of the frame, the strip beside the name included, stays empty
  space, and an edge under the name does not take the click. A selected
  group's name and frame are marked, and a toolbar appears by the name: add a
  lane in it, the group it is in, threads, remove, each named by its tooltip.
- **Renaming a group**: double-click its name, or Enter when it is selected.
- **Removing a group**: the toolbar's button, or Delete or Backspace when it
  is selected, at once. What was in it stays, one level out; one undo puts all
  of it back.
- **Moving a node**: the lane button of a node's toolbar becomes a menu of
  everything a node can be in: the board's groups in the shape they nest,
  indented, each followed by its lanes; then the lanes in no group; then
  neither. Lanes and groups are told apart, for assistive technology too. The
  current one is checked, and choosing it changes nothing. On a board with
  lanes only the menu and the button's name are what they are today; with
  neither there is no button.
- **Moving a group**: the same kind of menu, of groups and "No group". The
  group itself and those inside it are not offered. A board with no other
  group to offer, and a group in none, has no such button.
- **Moving a lane to a group**: a lane's toolbar has the same menu of groups on
  a board with groups. The lane goes to the right end of the lanes there.
- **Adding a lane**: the group toolbar's button adds one in that group, at the
  right end of its lanes. The tool at the side adds one in no group, as today.
- **Adding nodes**: "Add after" puts the new node where the selected node is,
  in its lane or its group. A double-click puts it in the lane whose band is
  there, or else in the innermost group whose frame is; elsewhere, and from the
  tool, in neither.
- **Comments on a group**: as on a lane. The badge is on the frame's top right
  corner, and is not covered by an inner frame's; the drawer opens from the
  badge and the toolbar, names the group, and brings its name into view beside
  it. A removed group's threads come back with it. The link the conversation
  shows for a comment the agent wrote (`features/transcript/boardCommentMarks.ts`)
  is there for a group too, and opens the board on it.
- A change made to a group by the agent, its name or what it is in, is marked
  as little as a lane's is today.
- **Undo and redo**, by the existing keys, cover each of these edits.
- State naming a group the board no longer has is dropped, as for a lane.
- The name goes on standing where no edge crosses it; its input, wider than
  the name if need be, opens over it, within reach of the frame.
- No sentence, tooltip or message that lists what can be selected or
  commented on leaves groups out.
- Docs: `docs/guides/boards.md` (a section on editing groups; commenting on
  one; the sentences saying the pane does not change groups, or that a node
  added in a frame stands outside it, go away).

Out of scope: dragging a node, a lane or a group into a group; choosing
several nodes at once; an edge that ends at a group; collapsing a group.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Pane tests: a group is added, renamed, put in another group, taken out
      of it and removed, each writing the operation it should; Escape and an
      empty name write nothing; its own insides are not offered to it
- [x] Pane tests: a node goes from no container to a group, to a lane in a
      group and back to neither from the menu, with the pointer and with the
      keyboard; choosing the current place writes nothing; a board with lanes
      only has the menu it had, and one with neither has none
- [x] Pane tests: a lane is added in a group from the group's toolbar, and
      moved into a group and out of it from its own
- [x] Pane tests: "Add after" and a double-click add a node in the group, the
      inner group or the lane in question, and outside every one in neither
- [x] Pane tests: selecting a group clears any other selection and the other
      way round; a click on a frame beside its name selects nothing; Delete,
      Enter and Escape act on the selected group, and not while an input is
      open
- [x] Pane tests: a thread is started and read on a group; the badge shows; a
      comment the agent wrote on a group has a link in the conversation that
      opens it
- [x] Pane tests: each edit is undone and redone, a removed group coming back
      with its nodes, lanes and inner groups in it
- [x] End-to-end: on a board without groups, a person adds a group, puts a
      node in it, and sees the node inside the frame
