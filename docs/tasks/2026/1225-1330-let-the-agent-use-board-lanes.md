---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-lanes
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1225-1330-let-the-agent-use-board-lanes
created_at: 2026-12-25T04:30:28Z
updated_at: 2026-12-25T04:54:05Z
---

# feat(board): let the agent read and change lanes with delta-board

## Overview

Boards have lanes and the pane draws them as columns, but the agent can reach
them only through `delta-board apply`, cannot see them in `delta-board show`,
and is told nothing of them by its skill. This task gives the `delta-board`
command its lane commands and options, prints lanes when it prints a board,
and teaches the agent when a diagram wants lanes and how to draw one that
reads well.

## Specification

- Commands (`backend/crates/gateway/board-client`), each one request, in the
  style of the existing ones:
  - `add-lane <board> --label <text> [--id <id>] [--before <lane-id>]` adds a
    lane, at the right end without `--before`.
  - `set-lane <board> <lane-id> [--label <text>] [--before <lane-id> | --last]`
    renames it and/or moves it; `--last` moves it to the right end. It needs
    at least one option; `--before` with `--last` is a usage error.
  - `rm-lane <board> <lane-id>` removes it and says which nodes it leaves in
    no lane.
  - `add-node` takes `--lane <lane-id>`; `set-node` takes `--lane <lane-id>`
    or `--no-lane` (both together are a usage error), and either is enough on
    its own.
- `show`:
  - A board with lanes prints a `lanes:` section before `nodes:`, one
    `<id>  <label>` per line, from left to right, and each node in a lane ends
    its line with `  [lane <lane-id>]`. A board without lanes prints exactly
    what it prints today.
  - `show <board> <node-id>` prints the node's lane too, with its label.
- Skill (`board-client/skill/SKILL.md`): the commands above, `lane` in a
  batch, and a section on lanes that says:
  - Use lanes when who or what each node belongs to — a person, a team, a
    system, a phase — is the point of the diagram, such as a process handed
    from one party to the next. Do not use them where belonging is not the
    point, and do not add them to a board the user drew without them unless
    they ask.
  - A node belongs to at most one lane; lanes are drawn left to right in
    their order, so put them in the order the work mostly flows.
  - The steps down the board come from the arrows between nodes in lanes, so
    connect each step to the next; do not try to say which row a node is in.
  - For an exchange that goes back and forth between the same parties, make
    each party a lane and each piece of work a node of its own. One node per
    party cannot show an order, since the arrows only go back and forth.
  - Removing a lane keeps its nodes.
  - One short batch as an example: two or three lanes, nodes in them, edges.
- Docs: `docs/guides/board-cli.md` (commands, `show`, the paragraph under
  `apply` that says `show` does not print lanes goes away).

Out of scope: any control in the pane.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] CLI tests: each new command and option sends the operation it should;
      each conflicting or missing option is a usage error; `rm-lane` prints
      the nodes it leaves in no lane, and nothing of nodes when there are none
- [x] CLI tests: `show` prints the lanes in order and each node's lane, for
      the whole board and for one node; the output for a board without lanes
      is unchanged
- [x] Server test: the commands run against a live server change the board
      file as specified
- [x] The commands the skill and the guide list are the ones the command has
