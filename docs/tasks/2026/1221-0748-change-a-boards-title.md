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
branch: task/1221-0748-change-a-boards-title
created_at: 2026-12-21T07:48:03Z
updated_at: 2026-12-21T08:12:51Z
---

# feat(board): let a board's title be changed after it is made

## Overview

A board's title is set when the board is created and cannot be changed
afterwards, so a person cannot fix a title the agent gave, and neither can the
agent.

Add the change as a board operation, so it travels the same path as node and
edge changes:

- Add an operation to `BoardOp` (`backend/crates/domain/delta-model/src/board/board_op.rs`)
  that sets the board's title, with its wire form in
  `backend/crates/gateway/delta-wire/src/board_api/board_op.rs` and the
  generated TypeScript bindings regenerated with `make gen`. It changes only
  the title; the board's id and path stay as they are.
- It is validated like today's title (`validate.rs`: one line, not empty).
- It is recorded in the change log the agent reads with `changes`, with a
  description in `op_description.rs` like the other operations; it raises
  `board_changed` like any other edit; and the pane's undo and redo cover it
  (the inverse restores the previous title).
- CLI (`backend/crates/gateway/board-client`): add `delta-board set-board
  <board> --title <text>`, and the same operation in `apply` batches. Update
  the usage text and the skill (`backend/crates/gateway/board-client/skill/SKILL.md`):
  its Commands list and the batch section.
- Pane (`frontend/packages/apps/web/src/features/board/`): double-clicking a
  board's tab edits the title in place, the same way a node is renamed: Enter
  commits, Escape cancels, an empty title is not accepted. The tab shows the new
  title once committed, and Ctrl+Z undoes it like other edits.
- Update `docs/guides/boards.md` and the board API documentation under
  `docs/guides/api/` where operations are listed.

Guard: existing operations, their wire forms, and the validation of node and
edge text stay as they are.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A backend test applies the new operation and asserts the stored board's
  title changed while its id and path did not, and that the change log records
  it as the person's or the agent's change with a description.
- [x] Backend tests assert an empty title and a multi-line title are rejected.
- [x] CLI tests cover `set-board <board> --title <text>` and the operation in
  an `apply` batch.
- [x] A pane test double-clicks a tab, types a new title, presses Enter, and
  asserts the tab shows it and the write was sent; Escape cancels; an empty
  title is not sent; Ctrl+Z restores the previous title.
- [x] `make check` passes (it includes the generated-bindings freshness check).
