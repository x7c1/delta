---
name: board
description: Read and change the boards of this delta session — diagrams of boxes (nodes) and arrows (edges) saved as .board.json files — with the delta-board command. Use when the user mentions a board, a box, an arrow, or a .board.json file.
---

# Boards

A board is a diagram of nodes (boxes) and edges (arrows between nodes), saved
as a `.board.json` file in this session's working directory. delta shows it to
the user. Read and change boards only with the `delta-board` command.

- Before creating a board, ask the user where to save it: propose a path
  relative to the working directory, ending in `.board.json`, and the title,
  and wait for the answer before running `delta-board create`. The board is a
  file the user commits and reviews, so where it lives is their choice. When
  the request already names the path, or its directory, do not ask: use it.
- Never edit a `.board.json` file directly, not even to fix it: run
  `delta-board`, which checks every change and keeps the file valid.
- Ids are minted by delta and stable: a node or edge keeps its id until it is
  removed, and one the user removes and brings back with an undo returns
  under the same id. Read them from the command's output (`added node <id>`)
  or from `delta-board show`, and use them in later commands. `add-node --id
  <id>` and `add-edge --id <id>` give a node or an edge an id of your choice
  instead.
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
- The user and you can talk about one node or edge in a comment thread on
  it. When `show` prints a line such as `1 comment thread awaits your reply;
  run delta-board comments`, or delta sends you a `<delta-board-notice>`
  such as `New comments on the board docs/orders.board.json. Read them with ...`,
  read and answer it (see [Comment threads](#comment-threads)).

## Commands

`<board>` is a path to a `.board.json` file, relative to the current directory
or absolute, inside the session's working directory.

- `delta-board list` — list the boards under the working directory, with
  their ids and titles.
- `delta-board create <board> --title <text>` — create an empty board; its
  directory must exist. Ask the user for the path first, unless the request
  names it (see above).
- `delta-board show <board> [<node-id>]` — print a board's nodes and edges
  with their ids, or one node and the edges touching it.
- `delta-board changes <board> [--all]` — print what the user changed on the
  board since you last ran it; `--all` adds your own changes.
- `delta-board comments <board>` — list the comment threads on the board's
  nodes and edges, those awaiting your reply first.
- `delta-board comment <board> <node-or-edge-id> --body <text> [--node | --edge]`
  — start a comment thread on a node or edge; `--node` or `--edge` tells
  them apart when both have the id.
- `delta-board thread <board> <thread-id> [--all]` — print a thread from your
  last comment in it on, oldest first; `--all` prints it from the start.
- `delta-board reply <board> <thread-id> --body <text>` — reply in a thread.
- `delta-board set-board <board> --title <text>` — change a board's title;
  its id and its file stay as they are.
- `delta-board rm-board <board>` — delete the board's file. Run it only when
  the user asks for that board to be deleted; never to tidy up, or to replace
  a board you would rather draw again. Its comment threads stay with delta,
  and come back if the file is restored.
- `delta-board add-node <board> --label <text> [--id <id>] [--note <text>]` —
  add a node.
- `delta-board set-node <board> <node-id> [--label <text>] [--note <text> | --no-note]`
  — change a node's label or note.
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

`apply` reads the operations from stdin. Give a node an explicit `id` when a
later operation of the same batch names it:

```sh
delta-board apply docs/orders.board.json <<'EOF'
{"ops": [
  {"op": "add-node", "id": "customer", "label": "Customer"},
  {"op": "add-node", "id": "order", "label": "Order", "note": "one purchase"},
  {"op": "add-edge", "from": "customer", "to": "order", "label": "places"}
]}
EOF
```

The other operations are `set-node` (`id`, and `label`, `note` or `"note":
null`), `remove-node` (`id`), `set-edge` (`id`, and `from`, `to`, `label` or
`"label": null`), `remove-edge` (`id`) and `set-board` (`title`, the board's
new title). A refused batch changes nothing, and the error names the index of
the failing operation.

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

- Running it marks those changes as read: the next run prints only newer
  ones, and `no changes by the user since you last looked` when there are
  none.
- The first run on a board prints at most the newest 100, after a line
  saying older ones were left out.
- Treat the user's changes as intended: build on them, and do not undo them
  unless the user asks.
- Only changes made through delta are listed. A board changed by editing its
  file or by a `git checkout` is not; `show` always prints the board as it is.

## Comment threads

A comment thread is a conversation between the user and you about one node or
one edge of a board, kept beside the board rather than in this conversation,
so that the question stays attached to the thing it is about.

```text
t-9c0d1e2f  node n-1a2b "API"  2 comments, last by person at 2026-12-20T03:00:00Z, awaiting your reply
t-3e4f5a6b  edge e-7a8b "API" -> "Queue" "enqueues"  1 comment, last by you at 2026-12-20T02:00:00Z
```

- A thread awaits your reply when its last comment is the user's. Read it
  with `delta-board thread <board> <thread-id>`, and answer in the thread with
  `delta-board reply`, not again in this conversation: delta shows each
  comment you write there as a link to its thread, so do not repeat or
  summarize it. When a notice leaves you nothing else to say, end with a few
  words, such as "Replied on the board."
- `thread` starts at the last comment you wrote in this session, so it prints
  what you said and what the user answered. When it leaves out older comments
  it says how many (`6 earlier comments not shown; ...`). Add `--all` when you
  no longer remember them and the new comment needs them to make sense, for
  example after this conversation was compacted.
- When the user comments, delta sends you a one-line message in a
  `<delta-board-notice>` tag that starts
  `New comments on the board <board>.` It is delta's notice, not the user's
  words, and does not carry the comments: run `delta-board comments <board>`,
  read each thread awaiting your reply, and answer in those threads. One
  notice may stand for several comments.
- Start a thread with `delta-board comment` only for a question you cannot
  settle yourself and that is about one node or edge. Ask about anything else
  in this conversation.
- A thread is not where a conclusion lives. When a thread settles something
  that should last, write it into the board itself — a node's note, a label —
  and do not leave it only in the thread.
- A thread stays with its node or edge as long as the board has that id.
  Once the node or edge is removed, its threads are no longer listed.
- A comment is not blank, at most 4000 characters, and may span lines; pass
  it as one quoted `--body` argument.

A `401`, or a message that the command runs only inside a delta session, means
this session's board credential is gone: the session ended, or delta could not
hand it a new one after a restart. Retrying does not help. Tell the user; delta hands the session a
new credential the next time it launches it (closing and reopening the
session does).
