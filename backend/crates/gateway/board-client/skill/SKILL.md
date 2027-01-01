---
name: board
description: Read and change the boards of this delta session — diagrams of boxes (nodes) and arrows (edges) saved as .board.json files — with the delta-board command. Use when the user mentions a board, a box, an arrow, a lane, a group, or a .board.json file.
---

# Boards

A board is a diagram of nodes (boxes) and edges (arrows between nodes), saved
as a `.board.json` file in this session's working directory. Its nodes may
stand in lanes (columns side by side) and in groups (named frames, one inside
another). delta shows it to the user. Read and change boards only with the
`delta-board` command.

- Before creating a board, ask the user where to save it: propose a path
  relative to the working directory, ending in `.board.json`, and the title,
  and wait for the answer before running `delta-board create`. The board is a
  file the user commits and reviews, so where it lives is their choice. When
  the request already names the path, or its directory, do not ask: use it.
- Never edit a `.board.json` file directly, not even to fix it: run
  `delta-board`, which checks every change and keeps the file valid.
- Ids are minted by delta and stable: a group, lane, node or edge keeps its id
  until it is removed, and one the user removes and brings back with an undo
  returns under the same id. Read them from the command's output (`added
  node <id>`) or from `delta-board show`, and use them in later commands.
  `--id <id>` on `add-group`, `add-lane`, `add-node` and `add-edge` gives an id
  of your choice instead: lowercase letters, digits and hyphens, starting with
  a letter or digit, at most 64 bytes.
- Do not place anything. No command takes or prints a position or a size:
  delta lays the board out.
- `apply` batches many changes into one call, applied all or nothing. Prefer
  it to a run of single commands when drawing or changing more than a few
  things.
- The user edits boards too, in delta's board pane. Before changing a board
  the user may have edited, and whenever `show` prints a line such as
  `3 changes by the user since you last looked; run delta-board changes`, run
  `delta-board changes <board>` to learn what they changed (see
  [What the user changed](#what-the-user-changed)). The count stops at
  `100+`: more than the 100 that the first `changes` on a board prints.
- The user and you can talk about one node, edge, lane or group in a
  discussion on it. When `show` prints a line such as `1 discussion awaits your
  reply; run delta-board comments`, or delta sends you a `<delta-board-notice>`
  such as `New comments on the board docs/orders.board.json. Read them with ...`,
  read and answer it (see [Discussions](#discussions)).

## Commands

`<board>` is a path to a `.board.json` file, relative to the current directory
or absolute, inside the session's working directory.

- `delta-board list` — list the boards under the working directory, with
  their ids and titles.
- `delta-board create <board> --title <text>` — create an empty board; its
  directory must exist. Ask the user for the path first, unless the request
  names it (see above).
- `delta-board show <board> [<node-id>]` — print a board's groups, lanes,
  nodes and edges with their ids, or one node and the edges touching it. Each
  group is indented under the one it is in. A node in a lane is marked
  `[lane <lane-id>]`; a node or a lane directly in a group,
  `[group <group-id>]`.
- `delta-board changes <board> [--all]` — print what the user changed on the
  board since you last ran it; `--all` adds your own changes.
- `delta-board comments <board> [--all]` — list the discussions on the
  board's nodes, edges, lanes and groups, those awaiting your reply first;
  `--all` adds the discussions the user resolved.
- `delta-board comment <board> <node-edge-lane-or-group-id> --body <text> [--node | --edge | --lane | --group]`
  — start a discussion on a node, edge, lane or group; the flag tells them
  apart when more than one has the id.
- `delta-board discussion <board> <discussion-id> [--all]` — print a discussion
  from your last comment in it on, oldest first; `--all` prints it from the
  start.
- `delta-board reply <board> <discussion-id> --body <text>` — reply in a
  discussion.
- `delta-board set-board <board> --title <text>` — change a board's title;
  its id and its file stay as they are.
- `delta-board rm-board <board>` — delete the board's file. Run it only when
  the user asks for that board to be deleted; never to tidy up, or to replace
  a board you would rather draw again. Its discussions stay with delta
  and come back if the file is restored, unless no board with its id has been
  listed or opened for 90 days.
- `delta-board add-group <board> --label <text> [--id <id>] [--before <group-id>] [--group <group-id>]`
  — add a group after its siblings, or in front of the sibling group
  `--before` names; inside another with `--group`.
- `delta-board set-group <board> <group-id> [--label <text>] [--group <group-id> | --no-group]`
  — rename a group, put it in another group, or take it out of all of them.
- `delta-board rm-group <board> <group-id>` — remove a group. What was in it
  stays on the board, one level out; the output names it.
- `delta-board add-lane <board> --label <text> [--id <id>] [--before <lane-id>] [--group <group-id>]`
  — add a lane at the right end, or to the left of the lane `--before` names;
  in a group with `--group`.
- `delta-board set-lane <board> <lane-id> [--label <text>] [--before <lane-id> | --last] [--group <group-id> | --no-group]`
  — rename a lane, move it to the left of another lane or, with `--last`, to
  the right end, or put it in a group or take it out of its group.
- `delta-board rm-lane <board> <lane-id>` — remove a lane. Its nodes stay on
  the board, in the group the lane was in, if any.
- `delta-board add-node <board> --label <text> [--id <id>] [--note <text>] [--lane <lane-id> | --group <group-id>]`
  — add a node, in a lane with `--lane` or in a group with `--group`.
- `delta-board set-node <board> <node-id> [--label <text>] [--note <text> | --no-note] [--lane <lane-id> | --no-lane | --group <group-id> | --no-group]`
  — change a node's label or note, move it to a lane or to a group, or take it
  out of the one it is in.
- `delta-board rm-node <board> <node-id>` — remove a node and every edge
  touching it.
- `delta-board add-edge <board> --from <id> --to <id> [--id <id>] [--label <text>]`
  — add an edge between two nodes.
- `delta-board set-edge <board> <edge-id> [--label <text> | --no-label] [--from <id>] [--to <id>]`
  — change or clear an edge's label, or move its ends to other nodes; the
  edge keeps its id.
- `delta-board rm-edge <board> <edge-id>` — remove an edge.
- `delta-board apply <board>` — apply the batch `{"ops": [...]}` read from
  stdin in one request.
- `delta-board help` — print the command list; `<command> --help` prints one
  command's usage.

## A batch

`apply` reads the operations from stdin. Give a group, a lane or a node
an explicit `id` when a later operation of the same batch names it:

```sh
delta-board apply docs/orders.board.json <<'EOF'
{"ops": [
  {"op": "add-node", "id": "customer", "label": "Customer"},
  {"op": "add-node", "id": "order", "label": "Order", "note": "one purchase"},
  {"op": "add-edge", "from": "customer", "to": "order", "label": "places"}
]}
EOF
```

`add-node` also takes `lane` or `group`, the id of the lane or the group the
node is in. The other operations are:

- `add-group` — `label`, and optionally `id`, `before` (a sibling group's id;
  without it the group goes after its siblings) and `group` (the group it is in)
- `set-group` — `id`, and `label`, `group` or `"group": null` (take it out of
  all groups)
- `remove-group` — `id`
- `add-lane` — `label`, and optionally `id`, `before` (a lane's id) and `group`
- `set-lane` — `id`, and `label`, `before` or `"before": null` (move it to the
  right end), `group` or `"group": null` (take it out of its group)
- `remove-lane` — `id`
- `set-node` — `id`, and `label`, `note` or `"note": null`, `lane` or
  `"lane": null` (take it out of its lane), `group` or `"group": null` (take it
  out of its group)
- `remove-node` — `id`
- `set-edge` — `id`, and `from`, `to`, `label` or `"label": null`
- `remove-edge` — `id`
- `set-board` — `title`, the board's new title

A refused batch changes nothing, and the error names the index of the failing
operation, counted from 0: `operation 1` is the second one.

## A node between two nodes

To put a new node between two connected nodes, move one end of the existing
edge to the new node and add an edge for the other half. Keep the id on the
half that carries the edge's meaning (its label, what was said about it).
To put a cart between the customer and the order of the batch above, keeping
the id and the label `places` on the edge from the customer (here `e-7a8b`):

```sh
delta-board apply docs/orders.board.json <<'EOF'
{"ops": [
  {"op": "add-node", "id": "cart", "label": "Cart"},
  {"op": "set-edge", "id": "e-7a8b", "to": "cart"},
  {"op": "add-edge", "from": "cart", "to": "order", "label": "becomes"}
]}
EOF
```

Do not remove and re-add an edge whose meaning continues: things attached to
an edge, such as comments or what you read of the board earlier, find it by
its id.

## Lanes

A lane is a column with a name, and its nodes stand inside it.

- Use lanes when the diagram follows work or data as it passes from one party
  to the next, and who does each step — a person, a team, a system — is part
  of the point. Make each party a lane, with its steps inside.
- That nodes fall into groups is not a reason for lanes. When the diagram
  shows what is inside what, use [groups](#groups); when it shows only what
  depends on what, draw it with neither.
- When the user asks for lanes or columns, use them. Otherwise do not add
  them to a board the user drew without them.
- A node belongs to at most one lane. Lanes are drawn left to right in their
  order, so put them in the order the work mostly flows. On a board with
  groups that order is among the lanes in the same group (or in none), so
  `--before` takes a lane of the same group.
- The steps down the board come from the arrows between nodes in lanes, so
  connect each step to the next. Do not try to say which row a node is in.
- When the same parties go back and forth, make each party a lane and each
  piece of work a node of its own. One node per party cannot show an order:
  its arrows only go back and forth.
- Removing a lane keeps its nodes, in the group the lane was in, if any.

A support request, where the customer and the support team take turns:

```sh
delta-board apply docs/support.board.json <<'EOF'
{"ops": [
  {"op": "add-lane", "id": "customer", "label": "Customer"},
  {"op": "add-lane", "id": "support", "label": "Support"},
  {"op": "add-node", "id": "report", "label": "Report a problem", "lane": "customer"},
  {"op": "add-node", "id": "ask", "label": "Ask for details", "lane": "support"},
  {"op": "add-node", "id": "answer", "label": "Send the details", "lane": "customer"},
  {"op": "add-node", "id": "fix", "label": "Fix the problem", "lane": "support"},
  {"op": "add-edge", "from": "report", "to": "ask"},
  {"op": "add-edge", "from": "ask", "to": "answer"},
  {"op": "add-edge", "from": "answer", "to": "fix"}
]}
EOF
```

## Groups

A group is a named frame around what is inside it: nodes, lanes and other
groups.

- Use groups when what is inside what is the point: the subnets in a VPC, the
  modules in a backend. Use [lanes](#lanes) when who does each step is.
- Use both when one part of such a diagram is a flow handed between parties:
  put the lanes in that part's group (`--group` on `add-lane`, or `group` in a
  batch).
- Do not gather nodes that are merely alike. Read "X is in <the group's name>"
  for each thing in the group: if it is not true as it reads, the group is not
  wanted.
- Make only the levels the real thing has. Do not put a frame around a single
  frame or node just to hold it, unless that boundary matters to the diagram.
- An edge joins two nodes, never a group. Edges may run both ways between two
  groups; delta chooses which group goes on top.
- A node is in a lane or directly in a group, not both: moving it to one takes
  it out of the other. A node in a lane is in whatever group the lane is in.
  Taking it out of the lane (`--no-lane`, or `"lane": null`) takes it out of
  that group too: to keep it there, move it to the group instead (`--group`).
  `--no-group` does nothing to a node in a lane.
- Removing a group keeps what was in it, one level out.
- When the user asks for groups or frames, use them. Otherwise do not add them
  to a board the user drew without them.
- In a batch, add the outer group before what goes in it.

A small network, with one group in another and the user outside both:

```sh
delta-board apply docs/network.board.json <<'EOF'
{"ops": [
  {"op": "add-group", "id": "vpc", "label": "VPC"},
  {"op": "add-group", "id": "private", "label": "Private subnet", "group": "vpc"},
  {"op": "add-node", "id": "user", "label": "User"},
  {"op": "add-node", "id": "lb", "label": "Load balancer", "group": "vpc"},
  {"op": "add-node", "id": "api", "label": "API", "group": "private"},
  {"op": "add-node", "id": "db", "label": "Database", "group": "private"},
  {"op": "add-edge", "from": "user", "to": "lb"},
  {"op": "add-edge", "from": "lb", "to": "api"},
  {"op": "add-edge", "from": "api", "to": "db", "label": "queries"}
]}
EOF
```

## What the user changed

`delta-board changes <board>` prints the user's changes to the board since
you last ran it on that board, oldest first, one per line. Each line starts
with who made it (`person`, or `agent` for your own with `--all`) and names
the ids with the labels as they were, so it reads without the board:

```text
person  renamed node n-1a2b "API" -> "API server"
person  removed node n-3c4d "Cache" (and edge e-5e6f to "Database")
person  added edge e-7a8b "API" -> "Queue" "enqueues"
person  retitled the board "Orders" -> "Checkout"
```

- Running it marks every change so far as read, your own included, even those
  it did not print: the next run, with `--all` or without, prints only newer
  ones, and `no changes by the user since you last looked` when there are
  none.
- The first run on a board prints at most the newest 100, after a line
  saying older ones were left out.
- Treat the user's changes as intended: build on them, and do not undo them
  unless the user asks.
- Only changes made through delta are listed. A board changed by editing its
  file or by a `git checkout` is not; `show` always prints the board as it is.

## Discussions

A discussion is a conversation between the user and you about one node,
edge, lane or group of a board, kept beside the board rather than in this
conversation, so that the question stays attached to the thing it is about.

```text
t-9c0d1e2f  node n-1a2b "API"  2 comments, last by person at 2026-12-20T03:00:00Z, awaiting your reply
t-3e4f5a6b  edge e-7a8b "API" -> "Queue" "enqueues"  1 comment, last by you at 2026-12-20T02:00:00Z
```

- A discussion awaits your reply when its last comment is the user's and the
  user has not resolved it. Read it
  with `delta-board discussion <board> <discussion-id>`, and answer in the
  discussion with `delta-board reply`, not again in this conversation: delta
  shows each comment you write there as a link to its discussion, so do not
  repeat or summarize it. When a notice leaves you nothing else to say, end with
  a few words, such as "Replied on the board."
- `discussion` starts at the last comment you wrote in this session, so it
  prints what you said and what the user answered. When it leaves out older
  comments it says how many (`6 earlier comments not shown; ...`). Add `--all`
  when you no longer remember them and the new comment needs them to make sense,
  for example after this conversation was compacted.
- When the user comments, delta sends you a one-line message in a
  `<delta-board-notice>` tag that starts
  `New comments on the board <board>.` It is delta's notice, not the user's
  words, and does not carry the comments: run `delta-board comments <board>`,
  read each discussion awaiting your reply, and answer in those discussions. One
  notice may stand for several comments.
- Start a discussion with `delta-board comment` only for a question you cannot
  settle yourself and that is about one node, edge, lane or group. Ask
  about anything else in this conversation.
- A discussion is not where a conclusion lives. When a discussion settles
  something that should last, write it into the board itself — a node's note, a
  label — and do not leave it only in the discussion.
- The user resolves a discussion once it is done with, and may reopen it; you
  cannot do either. `comments` leaves resolved discussions out, and `--all`
  lists them, marked `resolved by the user`. Resolving does not delete a
  discussion, and a reply you write in a resolved discussion reopens it, so
  reply there only when you have something the user needs to read.
- A discussion stays with its node, edge, lane or group as long as the board
  has that id. Once that is removed, its discussions are no longer listed.
- A comment is not blank, at most 4000 characters, and may span lines; pass
  it as one quoted `--body` argument.

A message that the server refused this session's board credential, or that the
command runs only inside a delta session, means this session's board credential is gone: the session ended, or delta could not
hand it a new one after a restart. Retrying does not help. Tell the user; delta hands the session a
new credential the next time it launches it (closing and reopening the
session does).
