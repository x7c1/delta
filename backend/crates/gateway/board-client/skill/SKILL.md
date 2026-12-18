---
name: board
description: Read and change the boards of this delta session — diagrams of boxes (nodes) and arrows (edges) saved as .board.json files — with the delta-board command. Use when the user mentions a board, a box, an arrow, or a .board.json file.
---

# Boards

A board is a diagram of nodes (boxes) and edges (arrows between nodes), saved
as a `.board.json` file in this session's working directory. delta shows it to
the user. Read and change boards only with the `delta-board` command.

- Never edit a `.board.json` file directly, not even to fix it: run
  `delta-board`, which checks every change and keeps the file valid.
- Ids are minted by delta and stable: a node or edge keeps its id until it is
  removed. Read them from the command's output (`added node <id>`) or from
  `delta-board show`, and use them in later commands. `add-node --id <id>`
  gives a node an id of your choice instead.
- Do not place anything. No command takes or prints a position or a size:
  delta lays the board out.
- `apply` batches many changes into one call, applied all or nothing. Prefer
  it to a run of single commands when drawing or changing more than a few
  things.

## Commands

`<board>` is a path to a `.board.json` file, relative to the current directory
or absolute, inside the session's working directory.

- `delta-board list` — list the boards under the working directory, with
  their ids and titles.
- `delta-board create <board> --title <text>` — create an empty board; its
  directory must exist.
- `delta-board show <board> [<node-id>]` — print a board's nodes and edges
  with their ids, or one node and the edges touching it.
- `delta-board add-node <board> --label <text> [--id <id>] [--note <text>]` —
  add a node.
- `delta-board set-node <board> <node-id> [--label <text>] [--note <text> | --no-note]`
  — change a node's label or note.
- `delta-board rm-node <board> <node-id>` — remove a node and every edge
  touching it.
- `delta-board add-edge <board> --from <id> --to <id> [--label <text>]` — add
  an edge between two nodes.
- `delta-board set-edge <board> <edge-id> (--label <text> | --no-label)` —
  change or clear an edge's label.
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
null`), `remove-node` (`id`), `set-edge` (`id`, and `label` or `"label":
null`) and `remove-edge` (`id`). A refused batch changes nothing, and the error
names the index of the failing operation.

A `401`, or a message that the command runs only inside a delta session, means
this session's board credential is gone: the session ended, or delta could not
hand it a new one after a restart. Retrying does not help. Tell the user; delta hands the session a
new credential the next time it launches it (closing and reopening the
session does).
