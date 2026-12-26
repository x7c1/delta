---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-groups
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1226-2224-add-groups-to-the-board-model
created_at: 2026-12-26T13:24:15Z
updated_at: 2026-12-26T14:17:45Z
---

# feat(board): let a board hold groups of nodes, lanes and other groups

## Overview

A board can say who does each step (lanes) but not what is inside what, so an
infrastructure diagram (a subnet in a VPC) or a module diagram cannot say its
main point. This task adds groups to the board's meaning: named containers
that hold nodes, lanes and other groups. It covers the model, the board file,
the operations of both board APIs, the record of changes, comment threads on a
group and the browser's undo history. Drawing groups, the `delta-board`
commands and the pane's editing come in later changes.

Lanes were added the same way; `apply_lane.rs`, `tests_lanes.rs` and the
server's `boards/lanes.rs` tests are the pattern to follow.

## Specification

### Model (`backend/crates/domain/delta-model/src/board/`)

- A group has an id and a one-line label, under the same rules as a lane's,
  and an optional `group`: the group it is directly in. Group ids are unique
  among groups. `Board` holds `groups`; it may be empty, and so may a group.
- A lane and a node each have an optional `group` too. Membership is written
  on the member, never as a list on the group.
- A node is in a lane or directly in a group, never both. The group around a
  node in a lane is its lane's.
- Lanes with the same `group` (or with none) are siblings: left to right, they
  stand in the order `lanes` has them. The order between lanes that are not
  siblings means nothing, and neither does the order of `groups`: a group may
  come before the one it is in.
- Groups nest to any depth, but never in a cycle. The check must not recurse
  once per level: a board file may be up to 4 MiB.
- An edge belongs to no group, and its ends stay nodes.

`Board::validate` refuses, each with an error and a `kind` of its own:
a group id used twice (`duplicate_group`), a node, lane or group naming a
group the board does not have (`dangling_group`, saying which of the three
named it), groups in a cycle, a group in itself included (`group_cycle`), and
a node with both a lane and a group (`two_containers`).

### Board file (`backend/crates/gateway/board-file`)

`groups` (`{"id", "label", "group"}`, one per line) is written between `lanes`
and `nodes`; a lane's `group` comes after its `label`, and a node's after its
`lane`. The `groups` key of a board with no groups, and a `group` that is
absent, are left out, so every existing file renders byte for byte as before.
The format version stays 1: no release has shipped boards.

### Operations, in the domain, on the wire and in both APIs

| Operation | Does |
|---|---|
| `add-group` | `label`, optional `id` (minted as `g-<token>`), optional `group` to put it in |
| `set-group` | `id`, and `label` and/or `group`. `"group": null` puts it in no group |
| `remove-group` | `id`. What was directly in it moves to the group it was in, or to no group when it was in none. Nothing else is removed |
| `add-node`, `set-node` | take an optional `group` |
| `add-lane`, `set-lane` | take an optional `group`. `"group": null` in `set-lane` puts the lane in no group |
| `remove-lane` | its nodes now move to the group the lane was in, or to no container when it was in none, as today |

- A field left out of a `set-` operation leaves that value as it is.
- `set-node` with a `lane` takes the node out of its group, and with a `group`
  out of its lane: the caller never clears the old place. `null` clears only
  its own field: `"lane": null` does nothing to a node directly in a group,
  and leaves a node that was in a lane in no container, whatever group the
  lane is in. An `add-node` or `set-node` that gives both a lane and a group
  is refused with `two_containers`; one of them beside a `null` is accepted.
- `before` must name a sibling, judged by where the lane is once the
  operation has run; any other lane is refused with `lane_not_sibling`, since
  it would change nothing the reader sees. The right end is the right end
  among the siblings. A lane already there has not moved.
- A lane that changes group goes to the right end of its new siblings unless
  `before` says otherwise. The lanes a removed group leaves go to the right
  end of the lanes around them, in the order they had. Naming the group a lane
  is already in moves nothing.
- `set-group` that would put a group in itself or in a group inside it is
  refused with `group_cycle`.
- An unknown group and a group id already in use are refused with
  `unknown_group` and `duplicate_group`.
- `remove-group` answers the ids of the nodes, lanes and groups that moved, in
  board order, and the group they moved to (`null` for none). `remove-lane`
  answers the group its nodes moved to beside the nodes.
- A batch stays all or nothing, and may name a group it added earlier.

### Record of changes

Every group operation, and a change of group by a node or a lane, reads as one
self-contained line naming the labels as they were, in the style of the
existing lines. For example:

- `added group g-1a2b "private subnets" in group "VPC"`
- `moved node n-1a2b "API" from lane "Shop" to group "VPC"` — one move, not
  two, when a node goes between a lane and a group
- `removed group g-1a2b "private subnets"`, with what it left and where

An operation that changes several fields still reads as one line. The recorded
operation keeps `lane` as it is and gains `group` beside it. Records already
stored, which have no `group`, must still be read.

### Comment threads

A thread can be about a group: the target kind `group`, beside `node`, `edge`
and `lane`, in the domain, the database, the wire and both APIs. The
`board_thread` table takes any kind, so no migration is needed. As for a lane,
a removed group's threads are hidden and show again when the group is back.

### Browser

- The generated wire types, the API mocks (`boardOps.ts`) and the undo history
  (`features/board/history.ts`) know the new operations.
- Undoing a removed group brings it back with its id, label and the group it
  was in, and puts back in it what was directly in it, its lanes in their
  order. Undoing a removed lane or node restores its group; undoing a change
  of group or lane puts a node back in the lane or the group it was in, and a
  lane back in its group and at its place among its siblings. Undoing and then
  redoing gives the board the first run gave, as a reader sees it: the same
  members everywhere and the same order of siblings.
- What the browser compares to mark changes (`features/board/changes.ts`)
  counts a node's change of group as a change of that node.
- The pane keeps drawing as it does now. A board with groups must still open,
  its groups not drawn.

### Docs

`docs/guides/api/boards.md` (format, operations, results, error kinds, comment
targets) and `docs/guides/board-cli.md` (the lines of `changes`, and the
operations `apply` takes).

Out of scope: the layout and the drawing of groups; new `delta-board` commands
and options, `comment --group` included; the output of `delta-board show`; the
skill; any control in the pane; an edge that ends at a group; a group inside a
lane.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Model tests: a group is added (with and without an id, at the top and in
      another group), renamed, moved into another group and out to the top
- [x] Model tests: removing a group that is empty, at the top, or in another
      group moves its nodes, lanes and groups one level out, puts the lanes at
      the right end of the lanes around them, and names all of them and their
      new group in the answer
- [x] Model tests: a node goes from a lane to a group, from a group to a lane,
      between groups and out to the top; `null` for the field it is not in
      changes nothing; a lane and a group together are refused
- [x] Model tests: a lane is added in a group, moved into, between and out of
      groups, and reordered among its siblings; a `before` that is not a
      sibling is refused; removing a lane in a group leaves its nodes in that
      group, and removing one in no group leaves them in none
- [x] Model tests: a group put in itself or in a group inside it is refused,
      and so is a board read with a cycle, a missing group named by a node, a
      lane or a group, a repeated group id, or a node with both a lane and a
      group, each with its own error; a chain of 10,000 nested groups is
      validated without overflowing the stack
- [x] File tests: a board with nested groups, a lane in a group and a node in
      a group renders and parses back unchanged, one group per line; a file
      without groups still renders byte for byte as it did
- [x] Server tests: both APIs apply a batch that adds a group and puts a lane,
      a node and another group in it, return each member's group on reading,
      and answer each refused operation with its kind
- [x] Server tests: a thread is started on a group, listed and replied to, is
      hidden once the group is removed and shows again when it is back
- [x] Change-record tests: each group operation, and a change of group by a
      node or a lane, reads as specified, and a stored record with no `group`
      is still read
- [x] History tests: undo and redo of each new operation, including a removed
      group that held nodes, lanes and a group beside other lanes, and a node
      moved from a lane to a group
- [x] A pane test opens a board with groups and shows its nodes
