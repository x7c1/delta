# Board API (`/board/*`)

## Overview

A board is a diagram of boxes (nodes) and arrows (edges) that the user and an
agent both edit, saved as a `.board.json` file in the user's repository
([The board file](#the-board-file)). Its nodes may stand in columns (lanes),
and named containers (groups) may hold nodes, lanes and other groups. The board
API is how an agent reads and changes the boards in its
session's working directory. It is a surface of its own, beside the browser's
`/api/*`:

- It takes a **board token** — a credential minted per session — instead of
  the per-run bearer token, so an agent can change boards and nothing else.
- Every board is named by a **path relative to the session's working
  directory**, checked before any file is opened, and never resolved through a
  symbolic link.
- Six endpoints for boards — list them, create one, read one, apply a batch
  of operations to one, read what a person changed on one since the
  session last looked, and delete one — and four for the
  [discussions](#discussions) on a board's nodes, edges, lanes and
  groups.
- Reading a board, and applying operations to one, answers the file's
  **revision**, a digest of its bytes, so a reader can tell versions of a
  board apart whoever wrote them.
- Every operation applied through Delta is **recorded** by board, with who
  made it, so the agent can learn what a person changed
  ([Recorded changes](#recorded-changes)).

The browser reads and changes the same boards, and their discussions,
through `/api/*` endpoints that name the session in the path
([Browser endpoints](#browser-endpoints)), and hears of every write through
Delta — the agent's or a person's — as a
[`board_changed` event](#the-board_changed-event) on `/ws` that says who made
it, a [`board_deleted` event](#the-board_deleted-event) for a board file
deleted, or a [`board_comments_changed` event](#the-board_comments_changed-event)
for a comment, or a discussion marked read, resolved or reopened. A change made
outside Delta is not announced; the pane showing a board
([boards.md](../boards.md)) revalidates it by its revision, and keeps the
layout it drew each board with through two more `/api/*` endpoints
([Kept layouts](#kept-layouts)).

An agent does not call these endpoints itself: it runs the board command,
`delta-board`, which sends them with its session's credential
([board-cli.md](../board-cli.md)).

Conventions shared with the rest of the server (the base URL, JSON bodies, the
framework's plain-text `400`/`415`/`422` for a body that does not decode) are in
[README.md](README.md). The shapes are defined by the backend's `delta-wire`
crate (`delta_wire::board_api`) and generated into `@delta/wire-gen`.

## The board token

Every `/board/*` request carries `Authorization: Bearer <board token>`. The
server mints a token for each Claude session it launches, resumes or re-adopts
after a restart, and accepts it only for that session (a Codex session gets
none): the request acts in that session's working directory and no other. A
missing, unknown or revoked token is refused with `401` and no body, and so is a token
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

## The board file

A board is a JSON file that holds only meaning, never a position. Delta writes
it in one layout, with one group, lane, node or edge per line, so a diff shows only
what changed:

```json
{
  "delta-board": 1,
  "id": "b-3f9a1c2d",
  "title": "Orders",
  "groups": [
    {"id": "store", "label": "Store"},
    {"id": "g-90ae13f2", "label": "Back office", "group": "store"}
  ],
  "lanes": [
    {"id": "shop", "label": "Shop", "group": "store"},
    {"id": "l-52b09e1f", "label": "Warehouse"}
  ],
  "nodes": [
    {"id": "order", "label": "Order", "note": "paid online", "lane": "shop"},
    {"id": "pack", "label": "Pack", "lane": "l-52b09e1f"},
    {"id": "ledger", "label": "Ledger", "group": "g-90ae13f2"}
  ],
  "edges": [
    {"id": "e-7c21a0b4", "from": "order", "to": "pack", "label": "starts"}
  ]
}
```

- `"delta-board"` is the format version.
- An id is lowercase letters, digits and hyphens, starts with a letter or
  digit, and is at most 64 bytes. Group ids are unique among the groups,
  lane ids among the lanes, node ids among the nodes and edge ids among the
  edges.
- The title and every label are one line and not blank. A `note` may span
  lines.
- `groups` are named containers, such as a network or a module. A node, a lane
  or a group names the group it is **directly** in by `group`, which must be a
  group of the board; a group does not list what it holds, and may hold
  nothing. Groups nest to any depth, but no group is inside itself. Groups
  directly in the same group, or in none, are siblings, in the order the list
  has them; the order between groups that are not siblings means nothing, so a
  group may come before the one it is in. The key is left out when the board has no groups.
- `lanes` are the columns that nodes stand in. Lanes in the same group, and
  lanes in no group, are **siblings**: they stand from left to right in the
  order the list has them. The order between lanes that are not siblings means
  nothing. The key is left out when the board has no lanes.
- A node may belong to one lane, named by `lane`, which must be a lane of the
  board. It is in a lane or directly in a group, never both: the group around a
  node in a lane is its lane's. An edge belongs to no lane and to no group.
- A `group`, a node's `note` and `lane` and an edge's `label` are left out when
  there is none.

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
| `404` | `session_not_found` | A [browser endpoint](#browser-endpoints) named a session that does not exist. |
| `404` | `discussion_not_found` | The board has no such [discussion](#discussions), or the discussion's target is not on the board now. |
| `409` | `board_exists` | A board is created where a file already is. |
| `409` | `discussion_resolved` | A person replied in a [resolved](#discussions) discussion. Nothing is written. |
| `422` | `board_unreadable` | The file is not a board this server reads. Never written. |
| `422` | `board_invalid` | A new board breaks a rule of the model (an empty title). |
| `422` | `board_ops_refused` | A batch was refused. Nothing is written. |
| `422` | `comment_refused` | A comment, or a discussion to be started, was refused — including a person's comment naming a conversation thread its session does not have. Nothing is written. |
| `500` | `board_io` | A file or the working directory could not be read or written; logged with the path. |
| `500` | `board_internal` | Another server fault, such as a failed session lookup; logged. |

The `kind` of an unreadable file is one of `io`, `too_large` (over 4 MiB),
`not_utf8`, `invalid_json`, `not_an_object`, `missing_version`,
`unsupported_version` (the file declares another format version: a board
written by a newer Delta), `unknown_key`, `malformed` (a key missing, given
twice, or of the wrong type) and `invalid_board` (the content breaks a board
rule).

The `kind` of a refused board or batch is one of `invalid_id`,
`duplicate_group`, `duplicate_lane`, `duplicate_node`, `duplicate_edge`,
`empty_text`, `line_break`, `dangling_group` (a node, a lane or a group names a
group the board does not have; the `error` says which), `dangling_lane`,
`dangling_edge`, `group_cycle` (a group inside itself), `two_containers` (a node
with both a lane and a group), `lane_not_sibling` (a lane put before one that is
not its sibling), `group_not_sibling` (a group put before one that is not its
sibling), `unknown_group`, `unknown_lane`, `unknown_node`,
`unknown_edge` and `mint_exhausted`.

The `kind` of a refused comment is `unknown_node`, `unknown_edge`,
`unknown_lane` or `unknown_group` (a discussion started on something the board
does not have), `empty_body` or
`body_too_long` (over 4000 characters; the `error` states the bound), or
`conversation_thread_not_found` (a person's comment, through a
[browser endpoint](#browser-discussions), named a
`conversation_thread_id` that is no thread of the session the path names).

## Endpoints

### `GET /board/boards`

The `.board.json` files under the session's working directory, sorted by path.
The walk skips hidden directories, `node_modules` and `target`, follows no
symbolic link, skips names that are not UTF-8, and stops after 10,000
directory entries, so a huge tree cannot stall the server. A subdirectory it
cannot read is skipped.

The boards Delta created there (`POST /board/boards`, recorded by working
directory and path) are added after the walk when it did not list them, so a
board created in a hidden directory such as `.tmp/` is listed too. Each is
listed only where a regular file is at its path, reached without a symbolic
link, and is read and reported as the walk reports a board; one the walk
listed is listed once. A created board whose file is gone or is no longer a
regular file is left out, and its record removed. The added boards count
neither toward the cap nor toward `truncated`, and are added to a truncated
listing too. Where the record cannot be read, the walk's boards are listed
alone. A board in a hidden directory that Delta did not create stays
unlisted.

- **200** — `truncated` is `true` when the walk stopped at its cap. A file that
  cannot be read is listed with why, rather than failing the list. `version`
  is the listing's version ([Listing versions](#listing-versions)):

  ```json
  {
    "boards": [
      { "state": "unreadable", "path": "broken.board.json", "kind": "invalid_json", "error": "not valid JSON: …" },
      { "state": "readable", "path": "docs/orders.board.json", "id": "b-3f9a1c2d", "title": "Orders" },
      { "state": "unreadable", "path": "new.board.json", "kind": "unsupported_version", "error": "…", "found_version": 2 }
    ],
    "truncated": false,
    "version": "5c0e…"
  }
  ```

Listing records the id of every readable board it lists as seen
([What is kept by a board's id](#what-is-kept-by-a-boards-id)).

### `POST /board/boards`

Creates an empty board. The id is minted: `b-` and eight hex digits.

```json
{ "path": "docs/orders.board.json", "title": "Orders" }
```

- **201** — the new board (the shape of `board` in `GET /board/board`).
- **400** — the path breaks a rule, or its directory does not exist (no
  directory is created).
- **409** — a file is already at the path.
- **422** — the title is empty or has a line break (`board_invalid`), or the
  body has an unknown field or misses one (plain text, from the framework).

### `GET /board/board`

The board at `?path=<board path>`, and the [revision](#revisions) of its
file.

- **200**:

  ```json
  {
    "board": {
      "id": "b-3f9a1c2d",
      "title": "Orders",
      "groups": [{ "id": "store", "label": "Store", "group": null }],
      "lanes": [{ "id": "shop", "label": "Shop", "group": "store" }],
      "nodes": [
        { "id": "customer", "label": "Customer", "note": "buys books", "lane": null, "group": null },
        { "id": "order", "label": "Order", "note": null, "lane": "shop", "group": null }
      ],
      "edges": [{ "id": "e-7c21a0b4", "from": "customer", "to": "order", "label": null }]
    },
    "revision": "5d41402abc4b2a76b9719d911017c592ae6f1c1e5a5b1c2f3e4d5c6b7a8f9e0d",
    "unread_changes": 0,
    "awaiting_replies": 1
  }
  ```

  `unread_changes` is how many operations a person made on the board since
  this session last read its changes
  ([`GET /board/board/changes`](#get-boardboardchanges)), so the agent notices
  there is something to read. It counts no further than 101, one more than
  the 100 a first read of the changes answers, so a value of 101 means "more
  than 100". Counting does not mark them read.
  `awaiting_replies` is how many of the board's
  [discussions](#discussions) await the agent's reply. The browser's
  read of the board leaves both fields out.
- **404** — no board at the path.
- **422** — the file cannot be read as a board (`board_unreadable`).

### `POST /board/board/ops`

Applies a batch of operations to the board at `?path=<board path>`, in order
and atomically, and writes the file. A later operation may name a group, a
lane or a node an earlier one added, so give it an explicit `id`.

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
| `{"op": "add-group", "id"?, "label", "before"?, "group"?}` | Adds a group, in the group `group` when given, in front of its sibling group `before`, or after its siblings when that is missing; with no `id`, one is minted (`g-<token>`). |
| `{"op": "set-group", "id", "label"?, "group"?}` | Changes a group's label and/or the group it is in. A missing field is left; `"group": null` puts it in no group. |
| `{"op": "remove-group", "id"}` | Removes a group. What was directly in it moves to the group it was in, or to no group when it was in none; the lanes go to the right end of the lanes there, in the order they had. |
| `{"op": "add-lane", "id"?, "label", "before"?, "group"?}` | Adds a lane, in the group `group` when given, in front of its sibling `before`, or at the right end when that is missing; with no `id`, one is minted (`l-<token>`). |
| `{"op": "set-lane", "id", "label"?, "before"?, "group"?}` | Changes a lane's label, moves it in front of its sibling `before` and/or puts it in a group. A missing field is left; `"before": null` moves it to the right end, naming the lane itself is the same as leaving `before` out, and `"group": null` puts the lane in no group. |
| `{"op": "remove-lane", "id"}` | Removes a lane. Its nodes stay on the board, in the group the lane was in, or in no container when it was in none. |
| `{"op": "add-node", "id"?, "label", "note"?, "lane"?, "group"?}` | Appends a node, in the lane `lane` or directly in the group `group` when one is given; with no `id`, one is minted (`n-<token>`). |
| `{"op": "set-node", "id", "label"?, "note"?, "lane"?, "group"?}` | Changes a node. A missing field is left; `"note": null` clears the note. A `lane` takes the node out of its group, and a `group` out of its lane. |
| `{"op": "remove-node", "id"}` | Removes a node and every edge touching it. |
| `{"op": "add-edge", "id"?, "from", "to", "label"?}` | Appends an edge; with no `id`, one is minted (`e-<token>`). A given id must be free, as for `add-node`; the board pane gives one to bring back an edge it removed. |
| `{"op": "set-edge", "id", "from"?, "to"?, "label"?}` | Moves an edge's ends and/or changes its label; the edge keeps its id. A missing field is left; `"label": null` clears the label. A new end must be a node on the board (`unknown_node` otherwise). |
| `{"op": "remove-edge", "id"}` | Removes an edge. |
| `{"op": "set-board", "title"}` | Changes the board's title, which follows the rules of a title (not empty after trimming, no line break). The board's `id` and its file's path stay as they are. |

A lane that an operation names and the board does not have is refused with
`unknown_lane`, and an `add-lane` with an id in use with `duplicate_lane`; a
group likewise with `unknown_group` and `duplicate_group`.

- **A lane's place** is among its siblings, the lanes in the same group or in
  none, judged by where the lane is once the operation has run: `before` must
  name one of them (`lane_not_sibling` otherwise), and the right end is that of
  the siblings. A lane that changes group goes to the right end of its new
  siblings unless `before` names one of them; naming the group it is already in
  moves nothing.
- **A node's place**: a `null` clears its own field only. `"lane": null` does
  nothing to a node directly in a group, and leaves a node that was in a lane
  in no container, whatever group the lane is in. Naming both a lane and a group
  is refused with `two_containers`; one of them beside a `null` is accepted.
- **A group** put in itself, or in a group inside it, is refused with
  `group_cycle`.
- **A group's place** is among its siblings, the groups directly in the same
  group or in none, in the order of the board's `groups`: an `add-group`'s
  `before` must name one of them (`group_not_sibling` otherwise).

An unknown operation or field is refused (plain-text `422` from the
framework), so a misspelled field is never silently dropped.

- **200** — the board as written, what each operation did, in the order of
  the batch, and the [revision](#revisions) of the file as written:

  ```json
  {
    "board": { "id": "b-3f9a1c2d", "title": "Orders", "groups": [], "lanes": [], "nodes": ["…"], "edges": ["…"] },
    "applied": [
      { "kind": "node-added", "id": "customer" },
      { "kind": "node-added", "id": "order" },
      { "kind": "edge-added", "id": "e-7c21a0b4" }
    ],
    "revision": "9c1185a5c5e9fc54612808977ee8f548b2258d31f2b7c4a1d0e3f6a9b8c7d6e5"
  }
  ```

  The other results are `group-added`, `group-set`, `group-removed`, which also
  lists the `nodes`, `lanes` and `groups` that were directly in the group, each
  in board order, and the `group` they moved to (`null` for none), `lane-added`,
  `lane-set`, `lane-removed`, which also lists the `nodes` that were in the lane
  and the `group` they moved to (`null` for none), `node-set`,
  `edge-set`, `edge-removed`, `node-removed`, which also lists the `edges` the
  removal took, and `board-set`, whose `id` is the board's own.
- **404** — no board at the path.
- **422** — the file cannot be read as a board (`board_unreadable`; a board of
  another format version is never rewritten), or an operation was refused
  (`board_ops_refused`, with its `index`). Nothing is written in either case.

Two changes of one board never lose each other: the server holds the board
file's lock across the read, the apply and the write, so the second waits for
the first. A read takes no lock; a write replaces the file atomically, so a
reader sees the board before or after a change.

### `DELETE /board/board`

Deletes the board file at `?path=<board path>`.

- **204** — the file is gone. No body.
- **400** — the path breaks a rule: it does not end in `.board.json`, leads
  outside the working directory, or passes through a symbolic link.
- **404** — no regular file is at the path.

Only that one file is removed: nothing else in the working directory, and
nothing Delta keeps by the board's id — its discussions, the layout the
pane kept, the [recorded changes](#recorded-changes) and each session's read
position in them. A board with the same id may still live in another worktree
or branch, and a file restored at a path (with git, say) brings all of them
back, since they are found by the id in the file. They are removed once no
board with that id has been seen for 90 days
([What is kept by a board's id](#what-is-kept-by-a-boards-id)). A file that
cannot be read as a board is deleted all the same, since the listing shows it
too.

The delete holds the board file's lock as a write does, so it waits for a
change in progress, and a change that comes after it finds no board (`404`).
It is announced as [`board_deleted`](#the-board_deleted-event) with `author`
`agent`.

### `GET /board/board/changes`

The operations a person made on the board at `?path=<board path>` since this
session last asked, oldest first, as [recorded](#recorded-changes). With
`?all=true` the agent's own operations are included too. The answer moves the
session's cursor for the board to the newest operation recorded on it, of any
author, so the next call answers only what came after.

- **200**:

  ```json
  {
    "changes": [
      { "author": "person", "recorded_at": "2026-12-19T09:30:00Z",
        "op": { "kind": "node-set",
                "node": { "id": "n-1a2b", "label": "API server" },
                "renamed_from": "API",
                "note": { "change": "kept" },
                "lane": { "change": "kept" },
                "group": { "change": "kept" } } },
      { "author": "person", "recorded_at": "2026-12-19T09:31:00Z",
        "op": { "kind": "node-removed",
                "node": { "id": "n-3c4d", "label": "Cache" },
                "edges": [{ "id": "e-5e6f",
                            "from": { "id": "n-3c4d", "label": "Cache" },
                            "to": { "id": "n-db", "label": "Database" },
                            "label": null }] } }
    ],
    "truncated": false
  }
  ```

  Each `op` says what one operation did, with the labels as they stood when
  it ran, so it reads without the board:

  | `kind` | Fields |
  |---|---|
  | `group-added` | `group` (`id`, `label`), and `outer`, the group it was added in (`null` when none) |
  | `group-set` | `group` with the label after; `renamed_from`, the label before when it changed; `outer`: `{"change": "kept"}` or `{"change": "moved", "from", "to"}`, each a group or `null` for none |
  | `group-removed` | `group`; the `nodes`, `lanes` and `groups` that were directly in it; and `outer`, the group they moved to (`null` for none) |
  | `lane-added` | `lane` (`id`, `label`); `before`, the lane it was put in front of (`null` at the right end); `group`, the group it was added in (`null` when none) |
  | `lane-set` | `lane` with the label after; `renamed_from`, the label before when it changed; `moved`: `{"change": "kept"}`, `{"change": "before", "lane"}` or `{"change": "to-right-end"}`, its place among its siblings, never `kept` when it changed group; `group`, as `outer` of `group-set` |
  | `lane-removed` | `lane`; the `nodes` that were in it; and `group`, the group they moved to (`null` for none) |
  | `node-added` | `node` (`id`, `label`), `note`, `lane` and `group`, the lane or the group it was added in (the other is `null`, and both are when it was added in neither) |
  | `node-set` | `node` with the label after; `renamed_from`, the label before when it changed; `note`: `{"change": "kept"}`, `{"change": "set", "text"}` or `{"change": "cleared"}`; `lane`: `{"change": "kept"}` or `{"change": "moved", "from", "to"}`, each a lane or `null` for none; `group`, the same for the group it is directly in. When a node went between a lane and a group, both are `moved` |
  | `node-removed` | `node`, and the `edges` the removal took |
  | `edge-added` | `edge`: `id`, `from` and `to` (each `id`, `label`), `label` |
  | `edge-set` | `edge` with its ends and label after (`null` when cleared), `old_label` (the label before; the same as `edge.label` when it was left), `old_from` and `old_to` (the end before, `id` and `label`, when that end moved; `null` when it stayed) |
  | `edge-removed` | `edge` |
  | `board-set` | `title`, the board's title after; `renamed_from`, the title before when it changed |

  A session's first call for a board answers the newest 100 operations at
  most, with `truncated` `true` when older ones were left out.
- **404** — no board at the path.
- **422** — the file cannot be read as a board (`board_unreadable`).

## Discussions

A discussion is a conversation between a person and the agent about one
node, edge, lane or group of a board. Discussions are kept in the server's
database, not in the board file:

- A discussion belongs to a board by the board's own `id`, like the
  [recorded changes](#recorded-changes), and names its target by kind (`node`,
  `edge`, `lane` or `group`) and id. Its id is minted: `t-` and eight hex digits.
- Each comment has its author (`agent` or `person`), the session it was
  written from, its body and when it was written. A body is not empty after
  trimming, at most 4000 characters, and may span lines. Comments are kept
  when the session that wrote them is deleted.
- A discussion is not deleted when its target leaves the board: the same
  board can differ between worktrees and branches. Every read checks the
  target against the board as read now: a discussion whose target is not on
  the board is left out of the listing and answered `404`
  (`discussion_not_found`) when read or replied to, and shows again once the
  board has that id again.
- A discussion **awaits the agent's reply** when it is not resolved and its
  newest comment is a person's.
- A discussion is **resolved** (`resolved`) once the person resolved it, and
  until they reopen it or the agent replies in it: put away, not deleted. Only
  the person resolves and reopens a discussion, through the
  [browser's endpoints](#browser-discussions); `/board/*` has no route for
  it, so that an agent cannot hide its answer before the person has read it.
  The agent's reply in a resolved discussion reopens it, so an answer is never
  left where the person does not look; the person's reply to a resolved
  discussion is refused (`409`, `discussion_resolved`). The state is kept on the
  discussion, shared by every session of the board.
- What the person has read is kept per discussion (one person uses a Delta
  server): a discussion is **unread** while it holds a comment by the agent
  newer than the last time the person marked it read or wrote in it. A comment
  the person writes counts as read.

Through `/board/*` the agent starts discussions and replies, always as
`agent`. The browser does the same as `person`
([Browser discussions](#browser-discussions)), and marks discussions
read, resolves and reopens them. Every comment written and every discussion
marked read, resolved or reopened is announced as
[`board_comments_changed`](#the-board_comments_changed-event). A person's
comment is also told to the agent
([Telling the agent](#telling-the-agent)); the agent's never is.

### `GET /board/board/discussions`

The discussions of the board at `?path=<board path>` whose target the board has
now and that are not resolved: those awaiting the agent's reply first, then the
others, each part with the discussion written in most recently first. With
`&all=true` the resolved discussions are listed too, among the others.

- **200** — each discussion with its target as the board names it now (a node's,
  a lane's or a group's `label`; an edge's ends with their labels, and its own
  label), how many comments it has, who wrote last and when, and whether it is
  resolved:

  ```json
  {
    "discussions": [
      { "id": "t-9c0d1e2f",
        "target": { "kind": "node", "node": { "id": "n-1a2b", "label": "API" } },
        "comments": 2, "last_author": "person",
        "last_written_at": "2026-12-20T03:00:00Z", "awaiting_reply": true,
        "resolved": false },
      { "id": "t-3e4f5a6b",
        "target": { "kind": "edge",
                    "edge": { "id": "e-7a8b",
                              "from": { "id": "n-1a2b", "label": "API" },
                              "to": { "id": "n-q", "label": "Queue" },
                              "label": "enqueues" } },
        "comments": 1, "last_author": "agent",
        "last_written_at": "2026-12-20T02:00:00Z", "awaiting_reply": false,
        "resolved": false },
      { "id": "t-5a6b7c8d",
        "target": { "kind": "lane", "lane": { "id": "l-3c4d", "label": "Backend" } },
        "comments": 1, "last_author": "agent",
        "last_written_at": "2026-12-20T01:00:00Z", "awaiting_reply": false,
        "resolved": false },
      { "id": "t-7c8d9e0f",
        "target": { "kind": "group", "group": { "id": "g-5e6f", "label": "VPC" } },
        "comments": 1, "last_author": "agent",
        "last_written_at": "2026-12-20T00:00:00Z", "awaiting_reply": false,
        "resolved": false }
    ]
  }
  ```

- **404** / **422** — as [`GET /board/board`](#get-boardboard).

### `POST /board/board/discussions`

Starts a discussion on a node, edge, lane or group of the board at
`?path=<board path>` with the agent's first comment:

```json
{ "target": { "kind": "edge", "id": "e-7a8b" }, "body": "Sync or async?" }
```

- **200** — the discussion, as
  [`GET /board/board/discussions/{discussion_id}`](#get-boardboarddiscussionsdiscussion_id)
  answers it.
- **404** — no board at the path.
- **422** — `comment_refused` with `kind` `unknown_node`, `unknown_edge`,
  `unknown_lane` or `unknown_group` when the board has no such node, edge, lane
  or group, or `empty_body` / `body_too_long`; `board_unreadable` when the
  file cannot be read as a board; an unknown field is refused by the framework.

### `GET /board/board/discussions/{discussion_id}`

The discussion, its comments oldest first. It starts at the newest comment the
agent of this session wrote in it: that agent had read what came before when
it wrote it. `earlier_comments` says how many older ones were left out, and is
absent when none were. With `&all=true`, or when this session's agent has
written none, every comment is answered. Nothing is recorded, so reading again
answers the same.

```json
{ "id": "t-3e4f5a6b",
  "target": { "kind": "node", "node": { "id": "n-1a2b", "label": "API" } },
  "started_at": "2026-12-20T02:00:00Z",
  "awaiting_reply": true,
  "resolved": false,
  "comments": [
    { "author": "agent", "written_at": "2026-12-20T02:00:00Z", "body": "Is this\nthe only entry?" },
    { "author": "person", "written_at": "2026-12-20T03:00:00Z", "body": "Yes." }
  ] }
```

- **404** — `discussion_not_found` when the board at `?path=` has no such
  discussion or its target is not on the board now; `board_not_found` when there
  is no board at the path.
- **422** — the file cannot be read as a board (`board_unreadable`).

### `POST /board/board/discussions/{discussion_id}/comments`

Adds the agent's reply to the end of the discussion: `{ "body": "…" }`. A
resolved discussion is reopened by it.

- **200** — the discussion with the reply and every other comment, as
  [`GET /board/board/discussions/{discussion_id}`](#get-boardboarddiscussionsdiscussion_id)
  answers it with `all=true`.
- **404** — as reading the discussion.
- **422** — `comment_refused` with `kind` `empty_body` or `body_too_long`, or
  `board_unreadable` as reading the discussion.

## Recorded changes

Every batch written through Delta — the agent's `POST /board/board/ops` and
the browser's `POST /api/sessions/{id}/board/ops` — is recorded in the
server's database, one entry per operation: when, for which session, by whom
(`agent` or `person`, as the [`board_changed` event](#the-board_changed-event)
says), and what it did, told with the ids and the labels and notes a reader
needs. What is recorded is what the apply did, not what the request asked.

- The history is keyed by the board's own `id` (the `id` in its file), not by
  its path: a renamed or moved board keeps its history, and every session
  working on the board shares it.
- A refused batch records nothing, and neither does creating a board.
- Each board keeps its newest 1000 operations; recording drops older ones.
- Recording happens after the write. A failure to record is logged and does
  not fail the change, which the board has already taken.
- Changes made outside Delta — editing the file by hand, a `git checkout`, a
  pull — are not recorded, since Delta does not watch the file system.

Each session keeps, per board, a cursor at the newest operation it has read:
[`GET /board/board/changes`](#get-boardboardchanges) answers what is newer
and moves it, and [`GET /board/board`](#get-boardboard) counts a person's
operations newer than it without moving it. A session's cursors go when the
session is deleted; the history stays.

## Revisions

A board's revision is the lowercase hex SHA-256 of its file's bytes. It
changes exactly when the file does, whoever wrote it — the agent through this
API, an editor, a branch switch or a pull — and two reads of an unchanged file
answer the same one. Treat it as opaque: compare it, never parse it.

`GET /board/board`, `POST /board/board/ops` and the browser's
`GET /api/sessions/{id}/board` and `POST /api/sessions/{id}/board/ops` answer
it as `revision`, and the [`board_changed` event](#the-board_changed-event)
carries the revision a write produced, so every reader can tell versions
apart. `POST /board/boards` answers the new board alone; its revision arrives
in the event.

## Listing versions

A listing's `version` is the lowercase hex SHA-256 of everything else the
listing says — every entry, readable or not, with all its fields, and
`truncated` — as the server serializes them. It changes exactly when the
listing does: a board added, renamed, moved or removed, retitled, or turned
readable or unreadable, by Delta or from outside it, and two listings of an
unchanged directory answer the same one. A board's content changing without
its title is not in the listing and leaves the version as it was. Treat it as
opaque: compare it, never parse it.

Every listing walks the directory afresh, so a board created, renamed or
deleted shows in the next listing. What the version saves is the listing's
body:
[`GET /api/sessions/{id}/boards`](#get-apisessionsidboards) answers `304`
with none when the caller holds the current version.

## What is kept by a board's id

The discussions on a board, the layout the pane kept, the
[recorded changes](#recorded-changes) and each session's read position in them
are kept in the server's database by the board's own `id`, not by its file.
Deleting the file removes none of them, since the same board may still exist
on another branch or in another worktree. Instead the server records when each
board id was last **seen**:

- a listing (`GET /board/boards`, `GET /api/sessions/{id}/boards`) sees the id
  of every readable board it lists;
- a read (`GET /board/board`, `GET /api/sessions/{id}/board`) sees the id of
  the board it reads, `304` answers included.

A time already recorded within the last day is kept as it is, so a pane
revalidating every few seconds writes nothing. When the server starts, it
removes everything kept by every board id not seen for **90 days**, and logs
how many board ids it removed. A board id that has data kept but no seen time
— data kept before the server recorded seen times, say — counts as seen when
the database is upgraded to record them, or else at the start that finds it,
so nothing is removed before its id has gone unseen for the whole period. A
board that comes back after that, on a branch checked out again, say, has lost
its discussions, its kept layout and its recorded changes; the file itself is
never touched.

## Browser endpoints

The browser reads a session's boards — to show one beside the session's
conversation — and changes and deletes them as a person through four endpoints under
`/api/`, and holds the discussions on them through seven more
([Browser discussions](#browser-discussions)). They take the per-run
bearer token like every `/api/*` route (a board token opens none, `401`),
name the session in the path, and act in that session's working directory
with exactly the [path rules](#board-paths) and [errors](#errors) above: the
server runs the same code as for the agent's `/board/*` and differs only in
how it finds the session, in the `author` of what it writes, and in what the
discussions add for the person (`unread`, marking a discussion read, and
resolving and reopening it). A
session that does not exist is `404` with `code` `session_not_found`, as the
other `/api/sessions/{id}/…` routes answer. The browser does not create
boards.

### `GET /api/sessions/{id}/boards`

The same listing as [`GET /board/boards`](#get-boardboards), with its
[version](#listing-versions) also in the `ETag` header as a strong entity tag
(`"<version>"`).

A request whose `If-None-Match` names the current version is answered
**304** with no body and the same `ETag`, matched as a board's revision is
below, so revalidating a listing that has not changed sends no listing back.
A request with any other version, or none, gets the listing. The page sends
the version of the listing it holds in memory.

### `GET /api/sessions/{id}/board`

The board at `?path=<board path>`, as
[`GET /board/board`](#get-boardboard) answers it, with its revision also in
the `ETag` header as a strong entity tag (`"<revision>"`).

A request whose `If-None-Match` names the current revision (quoted or not;
`*` matches any) is answered **304** with no body and the same `ETag`, so
revalidating a board that has not changed sends no board back. A request with
any other revision, or none, gets the board. The page sends the revision of the
board it holds in memory; the browser's HTTP cache takes no part
([HTTP caching](README.md#http-caching)).

### `POST /api/sessions/{id}/board/ops`

A person's change: applies a batch of operations to the board at
`?path=<board path>` exactly as
[`POST /board/board/ops`](#post-boardboardops) does — the same body, the same
answer, the same atomic batch and refusals (`404`, `422` with the refused
operation's `index`, nothing written), and the same board-file lock, so a
person's change and the agent's never lose each other. The write is announced
as `board_changed` with `author` `person`.

### `DELETE /api/sessions/{id}/board`

A person deletes the board file at `?path=<board path>` exactly as
[`DELETE /board/board`](#delete-boardboard) does — the same checks, answers
(`204`, `400`, `404`) and lock, and the same file alone removed, with what is
kept by the board's id left in place. The delete is announced as
`board_deleted` with `author` `person`. The pane does not record it in its
undo history: Ctrl+Z does not bring a deleted board back.

### Browser discussions

The [discussions](#discussions) of the board at
`?path=<board path>`, as the agent's `/board/board/discussions…` endpoints hold
them — the same code, the same bodies and the same refusals — but written as
`person`, recorded with the session the path names. The two that write a
comment also take the optional `conversation_thread_id` described below, and
refuse one that is no thread of the session. A request with a discussion
whose target is not on the board is `404` (`discussion_not_found`).

- `GET /api/sessions/{id}/board/discussions` — the listing of
  [`GET /board/board/discussions`](#get-boardboarddiscussions) with `all=true`,
  in the same order, resolved discussions included, each discussion also with
  `unread`: whether it holds a comment by the agent the person has not read.

  ```json
  { "discussions": [
      { "id": "t-3e4f5a6b",
        "target": { "kind": "node", "node": { "id": "n-1a2b", "label": "API" } },
        "comments": 2, "last_author": "agent",
        "last_written_at": "2026-12-20T03:00:00Z", "awaiting_reply": false,
        "resolved": false, "unread": true } ] }
  ```

- `POST /api/sessions/{id}/board/discussions` — starts a discussion with the
  person's first comment, as
  [`POST /board/board/discussions`](#post-boardboarddiscussions) does, and tells
  the agent of it. The body may also carry `conversation_thread_id`: the
  conversation thread open in the browser when the comment was sent (an id
  from the session's `threads`, as a [send](sends.md#post-apisends) names
  one), which the notice goes to.

  ```json
  { "target": { "kind": "node", "id": "n-1a2b" }, "body": "Which queue?",
    "conversation_thread_id": 4 }
  ```

  **200** answers the discussion with `agent_notice` added (see
  [Telling the agent](#telling-the-agent)). A `conversation_thread_id` that is
  no thread of the session — no such thread, or one of another session — is
  **422** `comment_refused` with `kind` `conversation_thread_not_found`, and
  nothing is written: it is checked before the comment is kept.
- `GET /api/sessions/{id}/board/discussions/{discussion_id}` — the discussion
  with every comment, as
  [`GET /board/board/discussions/{discussion_id}`](#get-boardboarddiscussionsdiscussion_id)
  answers it with `all=true`.
- `POST /api/sessions/{id}/board/discussions/{discussion_id}/comments` — adds
  the person's reply, as
  [`POST /board/board/discussions/{discussion_id}/comments`](#post-boardboarddiscussionsdiscussion_idcomments)
  adds the agent's, and tells the agent of it, answering as starting a
  discussion does. Its body is `{ "body": "…" }`, with the same optional
  `conversation_thread_id`, checked and refused as starting a discussion does. A
  resolved discussion takes no reply: **409** `discussion_resolved`, nothing
  written.
- `POST /api/sessions/{id}/board/discussions/{discussion_id}/read` — marks the
  discussion read by the person up to its newest comment: **204** with no body,
  or **404** / **422** as reading the discussion.
- `POST /api/sessions/{id}/board/discussions/{discussion_id}/resolve` — resolves
  the discussion, and
  `POST /api/sessions/{id}/board/discussions/{discussion_id}/reopen` reopens it:
  **200** answers the discussion as reading it does, with `resolved` as it now
  is; resolving a resolved discussion, or reopening an open one, changes
  nothing. **404** / **422** as reading the discussion. The agent's `/board/*`
  has no such route.

#### Telling the agent

A comment is written to get an answer, so once a person's comment is kept,
the session the path names is sent a one-line prompt, through the same send
queue the composer's sends take
([`POST /api/sends`](sends.md#post-apisends)). It goes to the conversation
thread the request's `conversation_thread_id` names — the one open in the
browser when the comment was sent, as a composer send goes to the thread open
when it is sent — so the notice, and the agent's reply to it, appear where the
person is working. A request without `conversation_thread_id` sends it to the
session's main thread.

```text
<delta-board-notice>New comments on the board docs/orders.board.json. Read them with `delta-board comments docs/orders.board.json` and reply in their discussions, not in this conversation.</delta-board-notice>
```

- The `<delta-board-notice>` tag marks it as Delta's: the browser shows such a
  message as a notice, not as something the person wrote.
- It names the board by the path the request gave, and does not carry the
  comment: the agent reads the discussions, so the transcript does not pile up
  comment bodies.
- While the agent is in a turn the prompt waits in the queue as any send
  does, and a closed session is resumed to take it.
- While that session already has the same prompt waiting, not yet typed, no
  second one is added: the comments written during one turn are announced
  once. This holds across the session's conversation threads: a comment
  written from another conversation thread while the prompt waits adds none
  (`already_waiting`), and the agent's reply appears in the thread of the
  prompt that was queued first. A send held for the person to release does
  not count, since it is never typed on its own.
- A session whose agent has no `delta-board` command — a Codex session, whose
  agent is started without the board command and its credential
  ([the board command](../board-cli.md)) — is sent nothing, since its agent
  could not run the command the prompt names. The answer is `not_sent`, with
  a `reason` naming the agent: `this session's agent, Codex, cannot read
  board comments`.

The answer to the comment is the discussion, as reading it answers it, with
`agent_notice` saying what became of the prompt:

```json
{ "id": "t-3e4f5a6b",
  "target": { "kind": "node", "node": { "id": "n-1a2b", "label": "API" } },
  "started_at": "2026-12-20T02:00:00Z",
  "awaiting_reply": true,
  "resolved": false,
  "comments": [
    { "author": "person", "written_at": "2026-12-20T02:00:00Z", "body": "Which queue?" }
  ],
  "agent_notice": { "status": "not_sent",
                    "reason": "session cannot be resumed (transcript missing): sess-1" } }
```

- `sent` — the prompt was sent, or waits in the queue.
- `already_waiting` — the same prompt already waits, so none was added.
- `not_sent` — the prompt was not sent, with the `reason`: the session's
  agent cannot read board comments (a Codex session, above), or the prompt
  could not be sent (the session cannot be resumed, its agent cannot reach
  the server). The comment is kept all the same. A failure to send is
  logged as a warning; a Codex session's answer, which is expected, is not.

## Kept layouts

A board file holds no positions: the board pane lays each board out itself
([boards.md](../boards.md#when-the-board-changes)). So that a reload draws the
same picture, the pane keeps the last layout of each board in the server's
database through two endpoints. They take the per-run bearer token like every
`/api/*` route (a missing or wrong token is `401`; a board token opens
neither) and fail with the `/api/*` error body (`error`, and `code` where one
applies; see [README.md](README.md)).

- A layout is keyed by the board's own `id` (the `id` in its file), not by a
  path or a session: it survives a rename and a branch switch, and every
  session and worktree showing the same board shares it. The id must follow
  the board id rule (`[a-z0-9][a-z0-9-]*`, at most 64 bytes), or the request
  is `400`. Whether a board with that id exists anywhere is not checked.
- The body is **opaque** to the server. `engine` is a short string (non-blank,
  at most 64 bytes) naming the layout that produced it, such as
  `"elk-layered-wrapped-groups/3"`; `layout` is a JSON object of at most **256 KiB** of JSON
  text. The server checks only those limits, stores both as given and returns
  them as stored; it never reads them. A pane that lays boards out differently
  writes a new `engine` value and ignores layouts kept under another.
- The **last write wins**: two panes showing the same board both save, and
  the later save is kept.
- Layouts of boards whose files are gone are left in place until no board
  with the id has been seen for 90 days
  ([What is kept by a board's id](#what-is-kept-by-a-boards-id)).

The shapes are `BoardLayout` and `SaveBoardLayoutRequest` in
`@delta/wire-gen` (`delta_wire::rest`).

### `GET /api/boards/{board_id}/layout`

The layout kept for the board:

```json
{ "engine": "elk-layered-wrapped-groups/3",
  "layout": { "nodes": { "n-1": { "x": 16, "y": 16, "width": 120, "height": 40 } } },
  "updated_at": "2026-12-18T09:30:00Z" }
```

- **200** with the layout as it was saved, `updated_at` being when.
- **404** when no layout is kept for that id.
- **400** when the id breaks the board id rule.

### `PUT /api/boards/{board_id}/layout`

Keeps a layout for the board, replacing any kept before:

```json
{ "engine": "elk-layered-wrapped-groups/3",
  "layout": { "nodes": { "n-1": { "x": 16, "y": 16, "width": 120, "height": 40 } } } }
```

- **204** with no body once it is kept.
- **400** when the id breaks the board id rule, `engine` is blank or longer
  than 64 bytes, `layout` is not a JSON object, or `layout` is over 256 KiB of
  JSON text. Nothing is kept.
- A body that does not decode, or lacks a field, gets the framework's
  plain-text rejection ([README.md](README.md)); a body over the server's
  general request limit (2 MiB) is `413`.

## The `board_changed` event

After every successful write through Delta — the agent's `POST /board/boards`
and `POST /board/board/ops`, and the browser's
`POST /api/sessions/{id}/board/ops` — the server sends a `board_changed` event
on the [`/ws` stream](live-channels.md#boards):

```json
{ "kind": "board_changed",
  "session_id": "sess-1",
  "path": "docs/orders.board.json",
  "revision": "9c1185a5c5e9fc54612808977ee8f548b2258d31f2b7c4a1d0e3f6a9b8c7d6e5",
  "author": "agent" }
```

- It is sent after the file is written and the board's lock released, for the
  session the request acted for: the one whose board token made it, or the
  one the browser named. `path` is relative to that session's working
  directory, as the request named it; `revision` is the revision written.
- `author` says who made the change, by the route it came through: `agent`
  for a write through `/board/*` (a create or a batch), `person` for a write
  through `/api/*`.
- A failed or refused request sends nothing.
- Other sessions that work in the same directory are not told; a pane showing
  the board for one of them catches up when it revalidates.

A board changed from outside Delta — a branch switch, a pull, an editor — is
not announced: Delta does not watch the file system. Watching the working
directory would take a new dependency and, on Linux, one inotify watch per
directory, which a large repository (`node_modules`) can exhaust; and the only
reader that needs a fresh board is the pane that shows it. So a write through
Delta is pushed, and anything else is pulled by that one pane: it revalidates
the board it shows with `If-None-Match` on focus and every few seconds while
it is visible, and an unchanged board costs a `304`.

## The `board_deleted` event

After every board file deleted through Delta — the agent's
`DELETE /board/board` and the browser's `DELETE /api/sessions/{id}/board` —
the server sends a `board_deleted` event on the
[`/ws` stream](live-channels.md#boards):

```json
{ "kind": "board_deleted",
  "session_id": "sess-1",
  "path": "docs/orders.board.json",
  "author": "person" }
```

- It is sent after the file is removed and the board's lock released, for the
  session the request acted for, with `path` as the request named it and
  `author` by the route it came through, as
  [`board_changed`](#the-board_changed-event) is.
- A pane refetches the session's board list, and drops the board's tab.
- A refused request sends nothing, and neither does a file deleted from
  outside Delta, which the pane finds when it next lists the boards.

## The `board_comments_changed` event

After every comment written through Delta — a discussion started or a reply, by
the agent through `/board/*` or by a person through `/api/*` — and every
discussion the person marks read, resolves or reopens, the server sends a
`board_comments_changed` event on the [`/ws` stream](live-channels.md#boards):

```json
{ "kind": "board_comments_changed",
  "session_id": "sess-1",
  "path": "docs/orders.board.json",
  "discussion_id": "t-9c0d1e2f" }
```

- It is sent once the store has taken the write, for the session the request
  acted for, with `path` as the request named it, as
  [`board_changed`](#the-board_changed-event) is.
- It carries none of the discussion: a pane refetches the board's discussions
  and the discussion it shows.
- A refused request sends nothing, and neither does a read.
- Discussions are kept by the board's id, so another session showing the same
  board — possibly under another path — holds the same discussions, though the
  event names only the session that acted. The web app therefore takes the
  event as news of every board it shows: each board pane open, in whichever
  session, refetches its discussions and the discussion it shows.
