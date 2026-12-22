---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'cd backend && cargo test -p board-client && cargo clippy -p board-client --all-targets -- -D warnings'
assignee: null
branch: task/1222-1803-ask-where-to-save-a-new-board
created_at: 2026-12-22T18:03:24Z
updated_at: 2026-12-22T18:07:03Z
---

# feat(board): ask the user where to save a new board before creating it

## Overview

When asked to draw a board, the agent picks the `.board.json` path itself and
runs `delta-board create` without saying where the file will go. The board is a
file in the user's working directory that is committed and reviewed like any
other, so where it lives is the user's choice: a path the agent picks silently
may land in a directory the user did not want, or one that should not be
committed.

Change the board skill
(`backend/crates/gateway/board-client/skill/SKILL.md`, embedded into every
Claude session's board plugin by `backend/crates/gateway/board-client/src/skill.rs`)
so that, before creating a board, the agent proposes a path (relative to the
working directory, ending in `.board.json`) and the title, asks the user, and
waits for the answer before running `delta-board create`. If the user named
the path (or its directory) in the request, the agent does not ask and uses it.
State the rule both as a bullet among the general rules at the top of the
skill and next to the `create` command in its command list, without
duplicating more than a pointer.

Also mention the behaviour in the user guide's "Drawing a board" section
(`docs/guides/boards.md`): the agent asks where to save a new board unless
the request names a path. If `docs/guides/board-cli.md`'s `create` section
describes how the agent picks a path, keep it consistent.

This changes text only; no command, flag or output of `delta-board` changes.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `SKILL.md` tells the agent to propose a path and wait for the user's
  answer before `delta-board create`, and not to ask when the user already
  gave the path.
- [x] A unit test in `backend/crates/gateway/board-client/src/skill.rs` asserts
  the skill carries that instruction (for example, that the text near
  `delta-board create` mentions asking the user for the path), so the rule is
  not dropped silently.
- [x] `docs/guides/boards.md`'s "Drawing a board" says the agent asks where
  to save a new board unless the request names a path.
- [x] The check command passes.
