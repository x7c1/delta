---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board
perspectives: [completeness, clarity, rust-module-structure, error-type-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'cd backend && cargo fmt --all -- --check && cargo build && cargo test -p delta-model -p board-file && cargo clippy --all-targets -- -D warnings && RUSTDOCFLAGS="-D warnings" cargo doc -p delta-model -p board-file --no-deps --document-private-items && cd .. && make check-backend-file-length'
assignee: null
branch: task/1217-1010-add-the-board-model-and-file-format
created_at: 2026-12-17T10:10:08Z
updated_at: 2026-12-17T10:48:07Z
---

# feat(board): add the board model and its file format

## Overview

This is the first step of a new feature, the **board**: a diagram of boxes
and arrows that the user and the agent both edit, shown in a pane beside the
conversation. The user and the agent edit only its meaning (what boxes exist,
what connects to what). Delta decides where things go on screen, so a board
holds no coordinates. A board is a file in the user's repository, so it can be
reopened in a later session.

Later steps add the API the agent calls, the CLI and skill handed to Claude
sessions, a watcher for outside edits, and the pane. This task adds only the
part that does no I/O beyond reading and writing one file: the model, the
operations that change it, and the file format. Nothing calls it yet.

### 1. The model, in `delta-model`

Add a `board` directory module to `backend/crates/domain/delta-model` and
export its types from the crate root. Keep the crate's rule: no serde, no I/O.

- `BoardId`, `NodeId`, `EdgeId`: string newtypes (use the crate's
  `string_newtype!`).
- `Node { id: NodeId, label: String, note: Option<String> }` and
  `Edge { id: EdgeId, from: NodeId, to: NodeId, label: Option<String> }`.
- `Board { id: BoardId, title: String, nodes: Vec<Node>, edges: Vec<Edge> }`.
  The vectors keep insertion order; that order is what the file is written in,
  so a git diff of a board shows only the lines added and removed.

Rules a valid board obeys, checked by one validation function that both the
operations and the file reader use:

- Every id matches `[a-z0-9][a-z0-9-]*` and is at most 64 bytes long. Node ids
  are unique among nodes, edge ids among edges.
- A label or title is not empty after trimming, and has no line break. A note
  may span lines. Store them as given (no trimming).
- Every edge's `from` and `to` name an existing node. An edge from a node to
  itself is allowed. Two edges between the same pair of nodes are allowed (they
  usually carry different labels).

The operations, as an enum `BoardOp`:

| Operation | Effect |
|---|---|
| `AddNode { id: Option<NodeId>, label, note }` | Appends a node. With no `id`, one is minted (below). A given `id` that already exists is an error. |
| `SetNode { id, label: Option<String>, note: Option<Option<String>> }` | Changes the label and/or the note (`Some(None)` clears the note). |
| `RemoveNode { id }` | Removes the node and every edge that touches it. |
| `AddEdge { from, to, label }` | Appends an edge with a minted id. |
| `SetEdge { id, label: Option<String> }` | Replaces the label (`None` clears it). |
| `RemoveEdge { id }` | Removes the edge. |

`Board::apply(&self, ops: &[BoardOp], mint: &mut impl IdMint) -> Result<(Board, Vec<Applied>), BoardError>`
applies a batch **atomically**: either every operation succeeds and the new
board is returned, or nothing changes and the error names the index of the
failing operation and why. A later operation in the batch may refer to a node
an earlier one added (this is how an agent draws a draft in one call), so the
batch needs a way to name a node it has not been given an id for: accept that
`AddNode` with an explicit `id` is the way to do it, and say so in the doc
comment. `Applied` reports, per operation, the ids it minted and the edges a
`RemoveNode` removed with the node, so a caller can tell the agent what
happened.

Ids that delta assigns must not collide when two branches of the same
repository each add a node and are later merged, so they are random rather
than a counter. The model stays deterministic: `IdMint` is a trait with one
method that returns a fresh random token; `apply` turns it into `n-<token>` or
`e-<token>` and asks again if the result already exists in the board. This
task adds the trait and a test implementation only; the random implementation
belongs to the caller that wires it up in a later step.

Errors: a `BoardError` type in the board module (not a variant of the crate's
existing `Error`, which is about parsing enum values), carrying which rule was
broken and the offending id or index as fields.

### 2. The file format, in a new gateway crate `board-file`

Add `backend/crates/gateway/board-file` (register it in
`[workspace.dependencies]` like the other gateway crates). It owns the JSON
twin of the model, following the crate convention that serialization lives in
gateway crates.

A board file looks like this, byte for byte (two-space indent, one node or edge
per line, keys in this order, a trailing newline, non-ASCII written as is,
`note` and an edge's `label` omitted when absent):

```json
{
  "delta-board": 1,
  "id": "b-3f9a1c",
  "title": "オンライン書店の注文",
  "nodes": [
    {"id": "customer", "label": "顧客", "note": "書店で買い物をする人"},
    {"id": "order", "label": "注文"}
  ],
  "edges": [
    {"id": "e-7c21", "from": "customer", "to": "order", "label": "確定する"}
  ]
}
```

An empty `nodes` or `edges` list is written as `[]` on the key's own line.

- `render(&Board) -> String` produces exactly that layout.
- `parse(&str) -> Result<Board, ParseError>` reads it. It accepts any valid
  JSON whitespace, not only `render`'s layout, because people and other tools
  edit these files. `"delta-board"` is the format version: a missing key, or a
  version other than `1`, is its own error variant carrying the version found,
  so a later step can show such a board read-only instead of overwriting it.
  Unknown keys are an error, so delta never drops data it does not understand
  when it rewrites a file. After decoding, the model's validation runs.
- `read(path) -> Result<Board, ReadError>` reads a file of at most 4 MiB
  (larger is an error, checked before reading it all) and parses it.
- `write(path, &Board) -> Result<(), WriteError>` writes atomically: a
  temporary file in the same directory, then a rename over the target, so a
  reader never sees half a file. It refuses to write when the target path is a
  symbolic link, so the later API cannot be pointed at a file outside the
  repository through a link the agent planted.

Name the error types and variants after what went wrong, keep the cause (the
`serde_json` error, the `io::Error`) as a source, and do not derive
`PartialEq` on them.

### Out of scope

Random id generation, any API or route, the CLI and skill, file watching,
storing layout or comments, and anything in the frontend.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `delta-model` exports `Board`, `BoardId`, `Node`, `NodeId`, `Edge`, `EdgeId`, `BoardOp`, `Applied`, `IdMint` and `BoardError`, and the crate still has no serde dependency (unit tests in `delta-model` exercise each type; `cargo build` passes)
- [x] `apply` tests cover each operation on success, and each of these failures leaving the board unchanged: an invalid id, a duplicate explicit node id, an empty or multi-line label, an edge naming a missing node, `SetNode` / `SetEdge` / `RemoveNode` / `RemoveEdge` on a missing id, and a batch whose third operation fails after two valid ones (the error names index 2)
- [x] A test shows a batch adding two nodes with explicit ids and an edge between them in one `apply`
- [x] A test shows `RemoveNode` removing the node's edges and reporting them in `Applied`
- [x] A test shows a minted id colliding with an existing one is retried, using a test `IdMint` that returns a taken token first
- [x] `board-file` tests show `render` producing the example above byte for byte, an empty board rendering `[]` lists, and `parse(render(b))` returning `b` for a board with notes, multi-line notes, unlabelled edges and non-ASCII text
- [x] `board-file` tests show `parse` accepting the example reformatted on one line, and failing with distinct error variants for invalid JSON, a missing version, version `2`, an unknown key, and a board that breaks a model rule (a dangling edge)
- [x] `board-file` tests show `write` then `read` round-tripping through a temporary directory, `write` refusing a symlinked target and leaving the link's target untouched, and `read` refusing a file over 4 MiB
- [x] `cargo clippy --all-targets -- -D warnings`, rustdoc with warnings denied, and the backend file-length check pass
