---
status: completed
pipeline_phase: null
plan: null
base_ref: feat/board-groups
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1227-1052-let-the-agent-use-board-groups
created_at: 2026-12-27T01:52:47Z
updated_at: 2026-12-27T02:12:09Z
---

# feat(board): let the agent use a board's groups

## Overview

Boards have groups and the pane draws them as frames, but the agent can reach
them only through `delta-board apply`, cannot see them in `delta-board show`,
and is told nothing of them by its skill. This task gives the `delta-board`
command its group commands and options, prints groups when it prints a board,
and teaches the agent when a diagram wants groups, when lanes, and when both.

## Specification

- Commands (`backend/crates/gateway/board-client`), each one request, in the
  style of the existing ones:
  - `add-group <board> --label <text> [--id <id>] [--group <group-id>]` adds a
    group, inside another with `--group`.
  - `set-group <board> <group-id> [--label <text>] [--group <group-id> | --no-group]`
    renames it, puts it in another group, or takes it out of all of them. It
    needs at least one option.
  - `rm-group <board> <group-id>` removes it and says what it leaves, and
    where.
  - `add-lane` takes `--group`, and `set-lane` takes `--group` or
    `--no-group`; either is enough on its own, and may be given with
    `--before` or `--last`.
  - `add-node` takes `--lane` or `--group`; `set-node` takes one of `--lane`,
    `--no-lane`, `--group` and `--no-group`.
  - `comment` takes `--group` beside `--node`, `--edge` and `--lane`, and finds
    a group by its id as it finds the others.
  - Options that exclude one another are a usage error together.
- `show`:
  - A board with groups prints a `groups:` section after the title (and the
    lines on unread changes and comments) and before `lanes:`, one
    `<id>  <label>` per line, each group right after the one it is in and
    indented by four spaces more, siblings in the board's order. Deep nesting
    must not overflow the stack.
  - The line of a lane, and of a node, that is directly in a group ends with
    `  [group <group-id>]`. A node in a lane keeps `  [lane <lane-id>]` alone:
    the lane's own line says which group it is in.
  - `show <board> <node-id>` prints the node's group with its label; for a
    node in a lane that is in a group, both, the lane first.
  - A board without groups prints exactly what it prints today.
- Skill (`board-client/skill/SKILL.md`): the description names groups; the
  commands above; groups in a batch; and a section on groups that says:
  - Use groups when what is inside what is the point: subnets in a VPC,
    modules in a backend. Use lanes when who does each step is. The skill
    today says that nodes falling into groups is no reason for lanes; that
    sentence now points to groups.
  - Both together: when one part of such a diagram is a flow handed between
    parties, put the lanes in that part's group.
  - Not to gather nodes that are merely alike. If "X is in <the group's name>"
    does not read as true, the group is not wanted.
  - Only the levels the real thing has; no frame around a single frame or
    node just to hold it, unless that boundary matters to the diagram.
  - Edges may run both ways between two groups; delta chooses which goes on
    top. An edge joins nodes, never groups.
  - A node is in a lane or in a group, not both; moving it to one takes it out
    of the other. Removing a group keeps what was in it, one level out.
  - Do not add groups to a board the user drew without them unless they ask.
  - In a batch, add the outer group before what goes in it.
  - One short batch as an example: a group in a group, nodes in them and
    outside them, edges.
  - The section on lanes says that `--before` takes a lane of the same group.
- Wherever the command's help, the skill or the guides say "node, edge or
  lane" of what a comment thread is about, or "nodes and edges", groups are
  named too: `docs/guides/api/README.md` and the doc comment in
  `delta-wire`'s `board_api/comment_threads_response.rs` (with the generated
  bindings) included.
- Docs: `docs/guides/board-cli.md` (commands, options, `show`, `comment`; the
  sentences that say groups have no command of their own go away).

Out of scope: any control in the pane; drawing.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] CLI tests: each new command and option sends the operation it should;
      each conflicting or missing option is a usage error; `rm-group` prints
      what it leaves and where, and nothing more when there was nothing in it
- [x] CLI tests: `show` prints nested groups indented, one listed before the
      group it is in included, with the group of each lane and node; one node
      with its lane and group; the output for a board without groups is
      unchanged; 10,000 nested groups are printed without overflowing the
      stack
- [x] CLI tests: `comment` starts a thread on a group by its id, and asks for
      the kind when a node has the same id
- [x] Server test: the commands run against a live server change the board
      file as specified
- [x] The commands the skill and the guide list are the ones the command has,
      and the example batches in the skill are accepted by a server
