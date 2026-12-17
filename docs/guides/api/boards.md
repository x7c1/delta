# Board API (`/board/*`)

## Overview

A board is a diagram of boxes (nodes) and arrows (edges) that the user and an
agent both edit, saved as a `.board.json` file in the user's repository. The
board API is how an agent reads and changes the boards in its session's working
directory. It is a surface of its own, beside the browser's `/api/*`:

- It takes a **board token** — a credential minted per session — instead of
  the per-run bearer token, so an agent can change boards and nothing else.
- Every board is named by a **path relative to the session's working
  directory**, checked before any file is opened, and never resolved through a
  symbolic link.
- Four endpoints: list the boards, create one, read one, and apply a batch of
  operations to one.

An agent does not call these endpoints itself: it runs the board command,
`delta-board`, which sends them with its session's credential
([board-cli.md](../board-cli.md)).

Conventions shared with the rest of the server (the base URL, JSON bodies, the
framework's plain-text `400`/`415`/`422` for a body that does not decode) are in
[README.md](README.md). The shapes are defined by the backend's `delta-wire`
crate (`delta_wire::board_api`) and generated into `@delta/wire-gen`.

## The board token

Every `/board/*` request carries `Authorization: Bearer <board token>`. The
server mints one token per session and accepts it only for that session: the
request acts in that session's working directory and no other. A missing,
unknown or revoked token is refused with `401` and no body, and so is a token
whose session no longer exists.

The two credentials never overlap: the per-run bearer token opens no
`/board/*` route, and a board token opens no `/api/*` route. The Origin/Host
guard applies to `/board/*` as to every path. Minting a session's token again
replaces the earlier one. Tokens live in the server's memory only, so a restart
drops them all. Why the agent gets a credential of its own is in
[security.md](../security.md#the-loopback-trust-boundary).

## Board paths

A board path names a board file relative to the session's working directory.
It must:

- be relative (not start with `/`) — kind `absolute`;
- separate its components with `/`, never `\` — kind `backslash`;
- contain no NUL byte — kind `nul_byte`;
- have no empty component (not empty, no `//`, no trailing `/`) — kind
  `empty_component`;
- have no `.` or `..` component — kind `dot_component`;
- end in `.board.json` — kind `not_board_file`;
- pass through no symbolic link: every existing component, from the working
  directory down, is checked without following links — kind `symbolic_link`.

A path that breaks a rule is refused with `400`, `code` `board_path_invalid`,
and `kind` naming the rule, before any file is opened or created.

## Errors

A failure carries the server's error shape — a readable `error` and a stable
`code` — with board details where they apply:

```json
{ "error": "operation 1: no node has id \"ghost\"", "code": "board_ops_refused", "kind": "unknown_node", "index": 1 }
```

- `kind` — the rule broken or why a file cannot be read (below).
- `index` — the position in the batch of the operation that was refused.
- `found_version` — the format version a file declares, when `kind` is
  `unsupported_version`.

| Status | `code` | When |
|---|---|---|
| `400` | `board_path_invalid` | The path breaks a [rule](#board-paths). |
| `400` | `board_parent_missing` | A board is created in a directory that does not exist. |
| `401` | — | No live board token (no body). |
| `404` | `board_not_found` | No regular file is at the path. |
| `409` | `board_exists` | A board is created where a file already is. |
| `422` | `board_unreadable` | The file is not a board this server reads. Never written. |
| `422` | `board_invalid` | A new board breaks a rule of the model (an empty title). |
| `422` | `board_ops_refused` | A batch was refused. Nothing is written. |
| `500` | `board_io` | A file or the working directory could not be read or written; logged with the path. |
| `500` | `board_internal` | Another server fault, such as a failed session lookup; logged. |

The `kind` of an unreadable file is one of `io`, `too_large` (over 4 MiB),
`not_utf8`, `invalid_json`, `not_an_object`, `missing_version`,
`unsupported_version` (the file declares another format version: a board
written by a newer Delta), `unknown_key`, `malformed` (a key missing, given
twice, or of the wrong type) and `invalid_board` (the content breaks a board
rule).

The `kind` of a refused board is one of `invalid_id`, `duplicate_node`,
`duplicate_edge`, `empty_text`, `line_break`, `dangling_edge`,
`unknown_node`, `unknown_edge` and `mint_exhausted`.

## Endpoints

### `GET /board/boards`

The `.board.json` files under the session's working directory, sorted by path.
The walk skips hidden directories, `node_modules` and `target`, follows no
symbolic link, skips names that are not UTF-8, and stops after 10,000
directory entries, so a huge tree cannot stall the server. A subdirectory it
cannot read is skipped.

- **200** — `truncated` is `true` when the walk stopped at its cap. A file that
  cannot be read is listed with why, rather than failing the list:

  ```json
  {
    "boards": [
      { "state": "unreadable", "path": "broken.board.json", "kind": "invalid_json", "error": "not valid JSON: …" },
      { "state": "readable", "path": "docs/orders.board.json", "id": "b-3f9a1c2d", "title": "Orders" },
      { "state": "unreadable", "path": "new.board.json", "kind": "unsupported_version", "error": "…", "found_version": 2 }
    ],
    "truncated": false
  }
  ```

### `POST /board/boards`

Creates an empty board. The id is minted: `b-` and eight hex digits.

```json
{ "path": "docs/orders.board.json", "title": "Orders" }
```

- **201** — the new board (the shape of `GET /board/board`).
- **400** — the path breaks a rule, or its directory does not exist (no
  directory is created).
- **409** — a file is already at the path.
- **422** — the title is empty or has a line break (`board_invalid`), or the
  body has an unknown field or misses one (plain text, from the framework).

### `GET /board/board`

The board at `?path=<board path>`.

- **200**:

  ```json
  {
    "id": "b-3f9a1c2d",
    "title": "Orders",
    "nodes": [
      { "id": "customer", "label": "Customer", "note": "buys books" },
      { "id": "order", "label": "Order", "note": null }
    ],
    "edges": [{ "id": "e-7c21a0b4", "from": "customer", "to": "order", "label": null }]
  }
  ```

- **404** — no board at the path.
- **422** — the file cannot be read as a board (`board_unreadable`).

### `POST /board/board/ops`

Applies a batch of operations to the board at `?path=<board path>`, in order
and atomically, and writes the file. A later operation may name a node an
earlier one added, so give such a node an explicit `id`.

```json
{
  "ops": [
    { "op": "add-node", "id": "customer", "label": "Customer" },
    { "op": "add-node", "id": "order", "label": "Order" },
    { "op": "add-edge", "from": "customer", "to": "order", "label": "places" }
  ]
}
```

The operations:

| Operation | Does |
|---|---|
| `{"op": "add-node", "id"?, "label", "note"?}` | Appends a node; with no `id`, one is minted (`n-<token>`). |
| `{"op": "set-node", "id", "label"?, "note"?}` | Changes a node. A missing field is left; `"note": null` clears the note. |
| `{"op": "remove-node", "id"}` | Removes a node and every edge touching it. |
| `{"op": "add-edge", "from", "to", "label"?}` | Appends an edge with a minted id (`e-<token>`). |
| `{"op": "set-edge", "id", "label"}` | Replaces an edge's label; `null` clears it. |
| `{"op": "remove-edge", "id"}` | Removes an edge. |

An unknown operation or field is refused (plain-text `422` from the
framework), so a misspelled field is never silently dropped.

- **200** — the board as written, and what each operation did, in the order of
  the batch:

  ```json
  {
    "board": { "id": "b-3f9a1c2d", "title": "Orders", "nodes": ["…"], "edges": ["…"] },
    "applied": [
      { "kind": "node-added", "id": "customer" },
      { "kind": "node-added", "id": "order" },
      { "kind": "edge-added", "id": "e-7c21a0b4" }
    ]
  }
  ```

  The other results are `node-set`, `edge-set`, `edge-removed`, and
  `node-removed`, which also lists the `edges` the removal took.
- **404** — no board at the path.
- **422** — the file cannot be read as a board (`board_unreadable`; a board of
  another format version is never rewritten), or an operation was refused
  (`board_ops_refused`, with its `index`). Nothing is written in either case.

Two changes of one board never lose each other: the server holds the board
file's lock across the read, the apply and the write, so the second waits for
the first. A read takes no lock; a write replaces the file atomically, so a
reader sees the board before or after a change.
