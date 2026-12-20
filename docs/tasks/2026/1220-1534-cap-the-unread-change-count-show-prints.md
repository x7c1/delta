---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check && grep -q "100+" backend/crates/gateway/board-client/skill/SKILL.md'
assignee: null
branch: task/1220-1534-cap-the-unread-change-count-show-prints
created_at: 2026-12-20T06:34:01Z
updated_at: 2026-12-20T07:14:18Z
---

# fix(board): cap the unread-change count `show` prints at the number `changes` first prints

## Overview

`delta-board show <board>` prints how many changes the user made since the
agent last looked (`Notices::lines` in
`backend/crates/gateway/board-client/src/output/mod.rs`, from
`unread_changes` that `GET /board/board` answers in
`backend/crates/apps/delta-server/src/board_api/get_board.rs`). The count
comes from `unread_board_changes` in
`backend/crates/gateway/delta-sqlite/src/store/board_changes.rs`, which
counts every unread person change with no bound. But the first
`delta-board changes` on a board prints only the newest
`FIRST_READ_BOARD_CHANGES` (100,
`backend/crates/domain/delta-usecase/src/ports/session_store/board_change_store.rs`).
So `show` can say "4210 changes by the user since you last looked; run
delta-board changes" and the agent then sees 100 of them, and the count is
also work that grows with the board's history on every `show`.

Cap the count at `FIRST_READ_BOARD_CHANGES`: the store counts at most
`FIRST_READ_BOARD_CHANGES + 1` unread changes (a `LIMIT` in a subquery, so
the database stops counting there), the server answers that count as now,
and `show` prints a count above `FIRST_READ_BOARD_CHANGES` as `100+` (the
constant, followed by `+`), e.g. `100+ changes by the user since you last
looked; run delta-board changes`. A count of 100 or less prints as now.
Update the doc comments that describe `unread_changes` (in
`backend/crates/gateway/delta-wire/src/board_api/board_response.rs` and the
store port) and the skill text
(`backend/crates/gateway/board-client/skill/SKILL.md`) where they describe
the count, so they say it stops at 100+. Use the constant, not a literal
`100`, in code.

Guard: the wire field `unread_changes` keeps its name and type, and the
browser's read still omits it. `delta-board changes` prints what it prints
now.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A store test records more than `FIRST_READ_BOARD_CHANGES + 1` unread
  person changes and asserts `unread_board_changes` answers
  `FIRST_READ_BOARD_CHANGES + 1`; one with fewer still answers the exact
  count
- [x] A board-client output test asserts that a count of
  `FIRST_READ_BOARD_CHANGES + 1` prints `100+ changes by the user since you
  last looked; run delta-board changes`, and that a count of exactly
  `FIRST_READ_BOARD_CHANGES` prints `100 changes ...`
- [x] The skill text says the count stops at 100+
  (`grep -q "100+" backend/crates/gateway/board-client/skill/SKILL.md`,
  appended to `check_command`)
- [x] `make check` passes
