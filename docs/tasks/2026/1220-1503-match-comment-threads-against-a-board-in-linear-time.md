---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1220-1503-match-comment-threads-against-a-board-in-linear-time
created_at: 2026-12-20T06:03:19Z
updated_at: 2026-12-20T06:32:27Z
---

# perf(board): match a board's comment threads against its nodes and edges in linear time

## Overview

Listing a board's comment threads (`shown_threads` in
`backend/crates/apps/delta-server/src/board_api/comment_threads.rs`) checks
each thread's target against the board as read now, so that a thread whose
node or edge has left the board is not shown. It does so through
`CommentTarget::mention`
(`backend/crates/domain/delta-model/src/board_comment/comment_target.rs`),
which finds the node or edge with `Board::node` / `Board::edge`
(`backend/crates/domain/delta-model/src/board/mod.rs`) — a linear search of
the board's `nodes` / `edges` vector — and then labels it with
`Board::mention_node` / `Board::mention_edge`
(`backend/crates/domain/delta-model/src/board/apply.rs`), which search the
nodes again (twice for an edge's ends). Listing therefore costs
threads × (nodes + edges), and grows with the square of a board that is
commented on throughout.

Make listing linear in threads + nodes + edges: build an index of the
board's nodes and edges by id once per listing, and resolve every thread's
target (and an edge's end labels) through it. A natural shape is a borrowed
lookup on `delta-model`'s board (for example a `BoardIndex<'a>` built from
`&Board` holding `HashMap<&NodeId, &Node>` and `HashMap<&EdgeId, &Edge>`)
with a `CommentTarget::mention_in(&index)` (or similar) that gives the same
`CommentTargetMention` as `mention` does; pick the names and placement that
fit the crate. Single lookups (reading one thread, starting one) may keep
using `mention`; they search once.

This is an internal improvement. Guard:

- The API's answers do not change: the same threads are shown, in the same
  order (the store's most-recent-first order, with threads awaiting a reply
  first, as the stable sort in `shown_threads` gives), with the same target
  mentions (a node's label; an edge's ends' labels, falling back to the id as
  `mention_node` does, and its label). The wire types under
  `backend/crates/libs/delta-wire` are not changed.
- `Board`'s serialized form (the `.board.json` file) does not change: the
  index is built from a board, never stored in it.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Resolving a thread's target through the index gives the same
  `CommentTargetMention` as `CommentTarget::mention` for a node, an edge
  (including an edge whose end is labelled and one whose end falls back to
  its id) and a missing node or edge (`None`), asserted by unit tests in
  `delta-model`
- [x] `shown_threads` resolves every thread through one index built per
  call; the existing comment-thread tests of `delta-server` pass without
  their expected answers or order being changed
- [x] `make check` passes
