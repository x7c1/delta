# The board command (`delta-board`)

## Overview

`delta-board` is the command an agent runs to read and change the boards —
diagrams of nodes, optionally in lanes and in groups, and edges, saved as
`.board.json` files — in its session's working directory. It is a thin client
of the [board API](api/boards.md): each command is one request with the
session's board token, and the output is plain text an agent reads, with every
id visible. What the user sees of a board, in the pane beside the conversation,
is in [boards.md](boards.md).

- It is part of the server binary: `delta-server board …`, and in a desktop
  install `delta-desktop board …`, since the desktop app runs the server in its
  own process. Inside a session it goes by `delta-board`.
- Delta installs it into every Claude session it launches: the session loads
  Delta's board plugin (`claude --plugin-dir`), which puts `delta-board` on
  the session's `PATH` and adds the `delta:board` skill telling the agent when
  and how to use it, and the session settings let `delta-board` run without a
  permission prompt. Codex sessions do not get it.
- It finds the server and the session's credential in a credentials file named
  by `DELTA_BOARD_CREDENTIALS`, and runs only inside a delta session.
- A board is named by a path as the agent sees it, relative to the current
  directory or absolute; a path outside the session's working directory is
  refused before any request.
- It exits `0` on success, `2` for a usage error, and `1` for anything else,
  with one line on stderr.

The command is compiled into the server rather than written as a script
around `curl` because the agent passes free text (labels, notes) that has to
become JSON, and a script would need `jq` or another interpreter the user's
machine may not have. Like `delta-server open-url`, it speaks plain HTTP/1.1
to the server on the loopback interface. The code is the `board-client`
crate.

## The credentials file

The command reads the path of a JSON file from the environment variable
`DELTA_BOARD_CREDENTIALS`:

```json
{"url": "http://127.0.0.1:7878", "token": "…", "workdir": "/home/me/repo"}
```

- `url` — the server's origin. Only `http://host[:port]` is taken.
- `token` — the session's [board token](api/boards.md#the-board-token).
- `workdir` — the session's working directory, which board paths are relative
  to.

On Unix the file must be readable by its owner only: a file with any group or
other permission bit set is refused, so a token another user could read is
never used. When the variable is unset or the file does not exist, the command
says that it runs only inside a delta session and exits `1`.

The shape is `board_client::Credentials`, written with its `render` function,
so the server that writes the file and the command that reads it share one
definition. The server writes the file each time it launches Claude for the
session, and again when it re-adopts a session whose pane outlived a restart of
the server, and removes it when the session ends. At start it removes every file
an earlier run left; re-adopting a surviving session writes its file again, with
a fresh token, at the path its pane already names. Who writes the file, its
mode and why only its path is on a command line are in
[security.md](security.md#the-loopback-trust-boundary).

## The board plugin

At start the server writes a Claude Code plugin directory,
`<data dir>/settings/<port>-board-plugin/`, replacing whatever an earlier run
left, and hands it to every Claude session it launches with `--plugin-dir`:

- `.claude-plugin/plugin.json` names the plugin `delta`, so the skill is
  `delta:board`.
- `skills/board/SKILL.md` is the board skill. Its text is
  `backend/crates/gateway/board-client/skill/SKILL.md`, embedded at build
  time.
- `bin/delta-board` is a `sh` script (mode `0755`) that runs the server's own
  executable with `board` and its arguments — the desktop binary in a desktop
  install, which dispatches `board` itself.

## Board paths

A `<board>` argument is a path to a `.board.json` file. The command:

1. resolves it against the current directory (an absolute path is taken as
   it is);
2. removes its `.` components and resolves each `..` lexically, without
   touching the filesystem;
3. sends the server the path relative to `workdir`, with `/` separators.

A path that ends up outside `workdir` is refused with a message naming
`workdir`, and no request is made. The current directory comes from the
operating system with symbolic links resolved; when it is inside `workdir`
only with `workdir`'s own links resolved, the resolved form of `workdir` is
used. The server still applies all of its own
[path rules](api/boards.md#board-paths).

## Commands

```text
delta-board list
delta-board create <board> --title <text>
delta-board show <board> [<node-id>]
delta-board changes <board> [--all]
delta-board comments <board> [--all]
delta-board comment <board> <node-edge-lane-or-group-id> --body <text> [--node | --edge | --lane | --group]
delta-board discussion <board> <discussion-id> [--all]
delta-board reply <board> <discussion-id> --body <text>
delta-board set-board <board> --title <text>
delta-board rm-board <board>
delta-board add-group <board> --label <text> [--id <id>] [--before <group-id>] [--group <group-id>]
delta-board set-group <board> <group-id> [--label <text>] [--group <group-id> | --no-group]
delta-board rm-group <board> <group-id>
delta-board add-lane <board> --label <text> [--id <id>] [--before <lane-id>] [--group <group-id>]
delta-board set-lane <board> <lane-id> [--label <text>] [--before <lane-id> | --last] [--group <group-id> | --no-group]
delta-board rm-lane <board> <lane-id>
delta-board add-node <board> --label <text> [--id <id>] [--note <text>] [--lane <lane-id> | --group <group-id>]
delta-board set-node <board> <node-id> [--label <text>] [--note <text> | --no-note] [--lane <lane-id> | --no-lane | --group <group-id> | --no-group]
delta-board rm-node <board> <node-id>
delta-board add-edge <board> --from <id> --to <id> [--id <id>] [--label <text>]
delta-board set-edge <board> <edge-id> [--label <text> | --no-label] [--from <id>] [--to <id>]
delta-board rm-edge <board> <edge-id>
delta-board apply <board>
delta-board help
```

An option takes its value as the next argument or after `=`
(`--label=Order`). `--` ends the options, for an argument that starts with `-`.
`<command> --help` prints that command's usage. No command takes or prints a
position: the layout is not the agent's.

### `list`

The boards under the working directory, one per line: the path relative to
the current directory, the id and the title — or why the file cannot be read.

```console
$ delta-board list
broken.board.json  unreadable: not valid JSON: expected value at line 1 column 1
docs/orders.board.json  b-3f9a1c2d  Orders
```

The search skips hidden directories, `node_modules` and `target`, but a
board created with `create` is listed wherever it is, a hidden directory such
as `.tmp/` included ([`GET /board/boards`](api/boards.md#get-boardboards)).
`no boards` is printed when there are none, and a last line says so when the
search stopped at its limit on directory entries.

### `create`

Creates an empty board; its directory must exist.

```console
$ delta-board create docs/orders.board.json --title Orders
created board b-3f9a1c2d  Orders  at docs/orders.board.json
```

### `show`

The board's id and title, then its nodes (`<id>  <label>`, the note indented
on the lines below), then its edges (`<id>  <from> -> <to>  <label>`), in the
board's order.

```console
$ delta-board show docs/orders.board.json
board b-3f9a1c2d  Orders
nodes:
customer  Customer
    buys books
order  Order
edges:
e-7c21a0b4  customer -> order  places
```

On a board with [lanes](boards.md#reading-a-board-with-lanes), a `lanes:`
section comes before the nodes, one `<id>  <label>` per line, from left to
right, and the line of a node in a lane ends with that lane's id:

```console
$ delta-board show docs/fulfilment.board.json
board b-52b09e1f  Fulfilment
lanes:
shop  Shop
depot  Depot
nodes:
order  Order  [lane shop]
    paid online
pack  Pack  [lane depot]
invoice  Invoice
edges:
e-1f2e3d4c  order -> pack  starts
```

On a board with [groups](api/boards.md#the-board-file), a `groups:` section
comes before the lanes, one `<id>  <label>` per line: each group right after
the one it is in and indented by four spaces more, those in the same group in
the board's order. The line of a lane, or of a node, that is directly in a group ends with
that group's id. The line of a node in a lane names the lane alone; the lane's
own line says which group it is in:

```console
$ delta-board show docs/network.board.json
board b-90ae13f2  Network
groups:
vpc  VPC
    public  Public subnet
    private  Private subnet
lanes:
ops  Operations  [group private]
nodes:
user  User
lb  Load balancer  [group public]
deploy  Deploy  [lane ops]
edges:
e-2b3c4d5e  user -> lb
```

With a node id, that node and each edge touching it, with the direction, the
id and label of the node at its other end, and the edge's label:

```console
$ delta-board show docs/orders.board.json order
order  Order
edges:
e-7c21a0b4  <- customer (Customer)  places
```

A node in a lane, or directly in a group, is printed with the id and label of
that lane or group; one in a lane that is in a group, with both, the lane
first (`[lane ops (Operations)]  [group private (Private subnet)]`):

```console
$ delta-board show docs/fulfilment.board.json pack
pack  Pack  [lane depot (Depot)]
edges:
e-1f2e3d4c  <- order (Order)  starts
```

When the user changed the board since the agent last ran
[`changes`](#changes) on it, a line says how many, after the title (at
the top with a node id); `show` does not mark them read:

```console
$ delta-board show docs/orders.board.json
board b-3f9a1c2d  Orders
3 changes by the user since you last looked; run delta-board changes
nodes:
…
```

The count stops at `100+`: past the 100 changes that the first
[`changes`](#changes) on a board prints, the line reads `100+ changes by the
user since you last looked; run delta-board changes`.

Likewise, when any of the board's
[discussions](#comments-comment-discussion-reply) await the agent's reply, a
line says how many, after the changes line:
`1 discussion awaits your reply; run delta-board comments`.

### `changes`

What the user changed on the board since this session last ran `changes` on
it, one operation per line, oldest first, from
[`GET /board/board/changes`](api/boards.md#get-boardboardchanges). Each line
starts with who made it and names the ids with the labels as they were when
the operation ran, so it reads without the board at hand. Running it marks
every operation recorded so far as read, the agent's own included.

```console
$ delta-board changes docs/orders.board.json
person  renamed node n-1a2b "API" -> "API server"
person  removed node n-3c4d "Cache" (and edge e-5e6f to "Database")
person  added edge e-7a8b "API" -> "Queue" "enqueues"
```

The lines are:

| Operation | Line |
|---|---|
| group added | `added group <id> "<label>"`, with ` in group "<label>"` when it is in one |
| group renamed | `renamed group <id> "<old>" -> "<new>"`, with ` and moved it to group "<label>"` (or the other ways below) when it moved too |
| group moved | `moved group <id> "<label>" from group "<old>" to group "<new>"`, `moved group <id> "<label>" to group "<new>"` when it was in none, `moved group <id> "<label>" out of group "<old>"` when it is in none now |
| group set to what it was | `set group <id> "<label>" without changing it` |
| group removed | `removed group <id> "<label>"`, with ` (leaving nodes <id> "<label>", <id> "<label>", lane <id> "<label>" and group <id> "<label>" in group "<label>")` for what was directly in it, ending `in no group)` when it was in none |
| lane added | `added lane <id> "<label>"`, with ` in group "<label>"` when it is in one, then ` before lane "<label>"` when it was not put at the right end |
| lane renamed | `renamed lane <id> "<old>" -> "<new>"`, with ` and moved it before lane "<label>"` or ` and moved it to the right end` when it moved too |
| lane moved | `moved lane <id> "<label>" before lane "<label>"`, `moved lane <id> "<label>" to the right end` |
| lane's group changed | in the same ways as a group moved, `moved lane <id> "<label>" from group "<old>" to group "<new>"`, with ` before lane "<label>"` when it was not put at the right end |
| lane set to what it was | `set lane <id> "<label>" without changing it` |
| lane removed | `removed lane <id> "<label>"`, with ` (leaving nodes <id> "<label>", <id> "<label>" in no lane)` for the nodes that were in it, ending `in group "<label>")` when the lane was in one |
| node added | `added node <id> "<label>"`, with ` in lane "<label>"` or ` in group "<label>"` when it is in one, then ` with note "<note>"` when it has one |
| node renamed | `renamed node <id> "<old>" -> "<new>"` |
| node's lane changed | `moved node <id> "<label>" from lane "<old>" to lane "<new>"`, `moved node <id> "<label>" to lane "<new>"` when it was in none, `moved node <id> "<label>" out of lane "<old>"` when it is in none now |
| node's group changed | the same with `group` for `lane`; between a lane and a group it is one move, `moved node <id> "<label>" from lane "<old>" to group "<new>"` |
| note changed | `set the note of node <id> "<label>" to "<note>"`, `cleared the note of node <id> "<label>"` |
| node set to what it was | `set node <id> "<label>" without changing it` |
| node removed | `removed node <id> "<label>"`, with ` (and edges <id> to "<label>", <id> from "<label>")` for the edges it took (`to itself` for a self-loop) |
| edge added | `added edge <id> "<from>" -> "<to>"`, with ` "<label>"` when it has one |
| edge label set | `labeled edge <id> "<from>" -> "<to>" "<label>"`, with ` (was "<old>")` when it had one |
| edge label cleared | `cleared the label of edge <id> "<from>" -> "<to>" (was "<old>")` |
| edge moved | `moved edge <id> "<from>" -> "<to>"`, with ` "<label>"` when it has one, then ` (was "<from>" -> "<to>")` with the edge as it was before, its label too when it had one |
| edge set to what it was | `set edge <id> "<from>" -> "<to>" without changing it` |
| edge removed | `removed edge <id> "<from>" -> "<to>"`, with ` "<label>"` when it had one |
| board retitled | `retitled the board "<old>" -> "<new>"` |
| board title set to what it was | `set the board's title "<title>" without changing it` |

A change of several things about one node is one line, in the order name, lane
or group, note, where the later ones say `it` and `its note`:
`renamed node <id> "<old>" -> "<new>", moved it to lane "<label>" and set its note to "<note>"`.

Text is quoted with `"` and `\` escapes, so a note's line break reads `\n`.
The line starts with `person` for the user's change; with `--all`, the
agent's own changes are listed too, starting with `agent`. With nothing new
it prints `no changes by the user since you last looked` (`no changes since
you last looked` with `--all`). The first run on a board prints the newest
100 at most, after the line `older changes were left out; these are the
newest`.

Only changes made through Delta are recorded: a board edited by hand or
changed by a `git checkout` is not listed, though `show` prints it as it is.

### `comments`, `comment`, `discussion`, `reply`

The [discussions](api/boards.md#discussions) on the board's nodes,
edges, lanes and groups: conversations between the user and the agent about
one of them, kept beside the board.

```console
$ delta-board comments docs/orders.board.json
t-9c0d1e2f  node n-1a2b "API"  2 comments, last by person at 2026-12-20T03:00:00Z, awaiting your reply
t-3e4f5a6b  edge e-7a8b "API" -> "Queue" "enqueues"  1 comment, last by you at 2026-12-20T02:00:00Z
$ delta-board discussion docs/orders.board.json t-9c0d1e2f
discussion t-9c0d1e2f  node n-1a2b "API"
you  2026-12-20T02:00:00Z
    Is this
    the only entry?
person  2026-12-20T03:00:00Z
    Yes, for now.
awaiting your reply
$ delta-board reply docs/orders.board.json t-9c0d1e2f --body "Then I will route the queue through it."
replied in discussion t-9c0d1e2f on node n-1a2b "API"
board: docs/orders.board.json
comment 3: Then I will route the queue through it.
$ delta-board comment docs/orders.board.json e-7a8b --body "Sync or async?"
started discussion t-5a6b7c8d on edge e-7a8b "API" -> "Queue" "enqueues"
board: docs/orders.board.json
comment 1: Sync or async?
```

- `comments` lists one discussion per line: its id, its target as the board has
  it now (`node <id> "<label>"`, `lane <id> "<label>"`, `group <id> "<label>"`, or `edge <id> "<from>" -> "<to>"` with
  ` "<label>"` when it has one), how many comments it has and who wrote last
  (`person` or `you`) and when. Discussions awaiting the agent's reply — the
  user wrote last — come first and end with `, awaiting your reply`. A
  discussion whose target is no longer on the board is not listed, and neither
  is one the user resolved in the board pane ([Commenting on the
  board](boards.md#commenting-on-the-board)); `--all` lists those too, each
  ending with `, resolved by the user`. A resolved discussion awaits no reply.
  With none it prints `no discussions on this board`.
- `discussion` prints the discussion's id and target, then each comment, oldest
  first: who wrote it and when, then its text indented, line by line; then
  `awaiting your reply` when the user wrote last, or `resolved by the user`
  when the user resolved it. It starts at the last
  comment the agent wrote in this session, which it had read the older ones
  to write, so a long discussion is not read again for each reply. A line such
  as `6 earlier comments not shown; add --all to read from the start` follows
  the target when there are older ones; `--all` prints every comment. A
  discussion the agent has not written in, in this session, is printed whole. No
  reading position is kept: the same command prints the same until someone
  writes.
- `comment` starts a discussion on a node, edge, lane or group with the first
  comment. The command reads the board to tell which of them has the id;
  `--node`, `--edge`, `--lane` or `--group` says which, and is needed when more
  than one has it. An id the board does not have is refused by the server
  (`no node has id …`).
- `reply` adds a comment to the end of a discussion. A reply in a discussion the
  user resolved reopens it. Otherwise only the user resolves and reopens a
  discussion, from the board pane ([why](api/boards.md#discussions)).
- Both `comment` and `reply` print the discussion, then the board's path from
  the session's working directory, and the comment's place in the discussion,
  counted from 1, with its start on one line. The
  browser reads these lines to show the comment in the conversation
  ([Commenting on the board](boards.md#commenting-on-the-board)).
- A `--body` is not blank, at most 4000 characters, and may span lines.

### `set-board`

Changes the board's title; its id and its file stay as they are. The title
follows the same rules as the one `create` gives: not blank, and one line.

```console
$ delta-board set-board docs/orders.board.json --title "Orders and payments"
changed the title of board b-3f9a1c2d
```

The same change in a batch for [`apply`](#apply) is
`{"op": "set-board", "title": "Orders and payments"}`.

### `rm-board`

Deletes the board's file
([`DELETE /board/board`](api/boards.md#delete-boardboard)). Only that file
goes: its discussions and what delta keeps of it by the board's id stay,
and come back if the file is restored (with git, say), until no board with that
id has been seen for 90 days
([What is kept by a board's id](api/boards.md#what-is-kept-by-a-boards-id)).
The skill tells the agent to run it only when the user asks for that board to be deleted.

```console
$ delta-board rm-board docs/orders.board.json
deleted board at docs/orders.board.json
```

A path with no board file is refused with `no board at …: no file is there`,
and one that does not end in `.board.json` with the path rule it breaks;
nothing is removed either way.

### `add-group`, `set-group`, `rm-group`

```console
$ delta-board add-group docs/network.board.json --label "Database subnet" --group vpc
added group g-5e6f7a8b
$ delta-board set-group docs/network.board.json g-5e6f7a8b --label Data --no-group
changed group g-5e6f7a8b
$ delta-board rm-group docs/network.board.json private
removed group private, leaving in group vpc: lanes ops
```

`add-group` mints an id unless `--id` gives one, and puts the group in no other
unless `--group` names one. The group goes after its siblings (the groups in the
same group, or in none), unless `--before` names one of them: then it goes in
front of that one. A `--before` that names no group, or a group that is not a
sibling, is refused. `set-group` changes the label (`--label`), puts the
group in another (`--group`), or takes it out of all of them (`--no-group`); it
needs at least one of them, and `--group` with `--no-group` is a usage error. A
group put in itself, or in a group inside it, is refused. `rm-group` keeps the
nodes, lanes and groups that were directly in the group: they move to the group
it was in, or to no group, and are named when there are any.

### `add-lane`, `set-lane`, `rm-lane`

```console
$ delta-board add-lane docs/fulfilment.board.json --label Buyer --before shop
added lane l-9a8b7c6d
$ delta-board set-lane docs/fulfilment.board.json l-9a8b7c6d --label Customer --last
changed lane l-9a8b7c6d
$ delta-board rm-lane docs/fulfilment.board.json depot
removed lane depot, leaving in no lane: pack
```

`add-lane` mints an id unless `--id` gives one, and puts the lane at the right
end unless `--before` names the lane to put it in front of; `--group` puts it
in a group. `set-lane` changes the label (`--label`), moves the lane in front
of another (`--before`) or to the right end (`--last`), and puts it in a group
(`--group`) or takes it out of the one it is in (`--no-group`). It needs at
least one of them, and `--before` with `--last`, or `--group` with
`--no-group`, is a usage error. On a board with groups, a lane is placed among
the lanes of the group the command leaves it in, or among those in no group:
`--before` naming any other lane is refused (`lane … cannot go before lane …`),
and a lane that changes group without `--before` goes to the right end there. `rm-lane` keeps the lane's nodes on the board, in
the group the lane was in if any, and names them when there are any.

### `add-node`, `set-node`, `rm-node`

```console
$ delta-board add-node docs/orders.board.json --label Book --note "what is sold"
added node n-1a2b3c4d
$ delta-board set-node docs/orders.board.json order --label Purchase --no-note
changed node order
$ delta-board rm-node docs/orders.board.json customer
removed node customer and edges e-7c21a0b4
```

`add-node` mints an id unless `--id` gives one, and puts the node in the lane
`--lane` names, directly in the group `--group` names, or in neither; giving
both is a usage error. `set-node` changes the label (`--label`), and changes
the note (`--note`) or clears it (`--no-note`). It also takes one of:

- `--lane` — move the node to a lane, out of a group it is directly in;
- `--no-lane` — take it out of its lane, and so out of the group the lane is
  in. It does nothing to a node directly in a group;
- `--group` — put it directly in a group, out of its lane;
- `--no-group` — take it out of the group it is directly in. It does nothing to
  a node in a lane, whatever group the lane is in.

`set-node` needs at least one of these options, and two of the last four, or
`--note` with `--no-note`, are a usage error. `rm-node` also removes
every edge touching the node.

### `add-edge`, `set-edge`, `rm-edge`

```console
$ delta-board add-edge docs/orders.board.json --from order --to n-1a2b3c4d --label contains
added edge e-5d6e7f80
$ delta-board set-edge docs/orders.board.json e-5d6e7f80 --no-label
changed edge e-5d6e7f80
$ delta-board set-edge docs/orders.board.json e-5d6e7f80 --from n-1a2b3c4d --to order
changed edge e-5d6e7f80
$ delta-board rm-edge docs/orders.board.json e-5d6e7f80
removed edge e-5d6e7f80
```

`add-edge` mints an id unless `--id` gives one. `set-edge` changes the label
(`--label`), clears it (`--no-label`), or moves the edge's ends to other nodes
(`--from`, `--to`), keeping the edge's id; it needs at least one of them, and
`--label` with `--no-label` is a usage error. Moving an end, rather than
removing the edge and adding another, keeps what is attached to the edge by
its id.

### `apply`

Reads a batch from stdin in the form the API takes, `{"ops": [ … ]}` (the
operations are listed under
[`POST /board/board/ops`](api/boards.md#post-boardboardops)), and sends it as
one request: many changes in one call, applied atomically. Give a group, a
lane or a node an explicit `id` when a later operation of the batch names it.

```console
$ delta-board apply docs/orders.board.json <<'EOF'
{"ops": [
  {"op": "add-node", "id": "customer", "label": "Customer"},
  {"op": "add-lane", "id": "shop", "label": "Shop"},
  {"op": "add-node", "id": "order", "label": "Order", "lane": "shop"},
  {"op": "add-edge", "from": "customer", "to": "order", "label": "places"}
]}
EOF
added node customer
added lane shop
added node order
added edge e-7c21a0b4
```

### `help`

`delta-board help` (or `--help`) prints the command list, one line each.

## Output

Every change prints one line per applied operation, in the order of the
batch, naming the id it gave or changed: `added group <id>`, `changed group
<id>`, `removed group <id>` (with `, leaving in group <id>: nodes <ids>; lanes
<ids>; groups <ids>` for what was in it, or `in no group`), `added lane <id>`,
`changed lane <id>`, `removed lane <id>` (with `, leaving in no lane: <ids>`
when it had nodes, or `in group <id>`), `added node <id>`, `changed node <id>`, `removed node <id>` (with
` and edges <ids>` when edges went with it),
`added edge <id>`, `changed edge <id>`, `removed edge <id>` and
`changed the title of board <id>` (with the board's own id). This is how
the agent learns the ids delta minted.

## Exit codes and errors

| Code | When |
|---|---|
| `0` | The command did what it was asked. |
| `1` | Anything else, with one line on stderr. |
| `2` | A usage error: an unknown command, an unknown, missing, repeated or conflicting option, or a wrong number of arguments. The error is followed on stderr by the usage of that command (of every command, for an unknown one). |

The causes of exit `1` include: no credentials (not inside a session), a
credentials file others may read, a board path outside `workdir`, a server
that cannot be reached, and an error the server answered with — its `error`
text; for a refused batch the text names the index of the failing operation,
counted from 0, and nothing was written. `apply` also checks the batch's form
before it sends it:

```console
$ delta-board apply docs/orders.board.json <<< '{"ops": [{"op": "add-node", "id": "a", "label": "A"}, {"op": "rm-node", "id": "ghost"}]}'
delta-board: stdin is not a batch of the form {"ops": [ … ]}: unknown variant `rm-node`, …
$ delta-board apply docs/orders.board.json <<< '{"ops": [{"op": "add-node", "id": "a", "label": "A"}, {"op": "remove-node", "id": "ghost"}]}'
delta-board: operation 1: no node has id "ghost"
```

When the server answers `401`, the command says that it refused this session's
board credential: the session ended, or the server restarted and could not give
the session a new one.
