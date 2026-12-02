---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check"
assignee: null
branch: task/1202-0846-stop-without-arming-claude-code-exit
created_at: 2026-12-01T23:45:06Z
updated_at: 2026-12-02T00:55:14Z
---

# fix: stop a turn without arming Claude Code's exit on an empty composer

## Overview

The Stop button in the In progress band ends a turn by pressing `Escape` and
then `Ctrl+C` in the session's pane
(`press_escape_and_clear_composer` in
`backend/crates/domain/delta-usecase/src/interactor/escape_pane.rs`, called
from `stop_turn.rs`). The `Ctrl+C` is there to empty the composer: Claude Code
restores a prompt it dropped before any reply streamed, and the next queued
send would be spliced into it.

When the composer is already empty, Claude Code takes that `Ctrl+C` as the
first of the two presses that exit it and shows "Press Ctrl-C again to exit"
for about two seconds. If the user presses `Ctrl+C` in the terminal pane during
that window, Claude Code exits and the session ends. When a queued send follows,
its keystrokes disarm the hint; when nothing is queued, the hint is left armed.

Change Stop so that it never leaves Claude Code armed to exit, while keeping
both guarantees it gives today: the in-flight turn is interrupted, and the
composer is empty before the next queued send is typed.

The approach is open. Candidates, to be checked against a real Claude Code:

- Read the pane (`TmuxDriver::capture_pane` already exists) after `Escape` and
  send `Ctrl+C` only when the composer holds text.
- After `Ctrl+C`, send a keystroke that disarms the exit hint without typing
  into the composer or opening anything.
- Clear the composer with a key sequence that is not `Ctrl+C` but still clears
  a multi-line composer wherever the cursor sits (note the existing comment on
  why `C-u` is not enough).

Whichever is chosen, observe the behaviour with the real `claude` CLI in a tmux
pane on the development machine before settling on it, and record the Claude
Code version it was observed with in the doc comment, as the existing comment
does. Keep the doc comments of `press_escape_and_clear_composer` and
`stop_turn` accurate.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Use-case tests with the fake tmux driver pin the key sequence Stop sends
      for an empty composer and for a composer holding text (single and
      multi-line), so that a change to the sequence fails a test.
- [x] Existing Stop tests (refusals, the queued send dispatched after Stop)
      still pass.

### Before merge (verified outside the check command)

- [x] With the real `claude` CLI running in a tmux pane on the development
      machine: Stop during a streaming reply with an empty composer leaves no
      "Press Ctrl-C again to exit" hint, and a following `Ctrl+C` in the pane
      does not exit Claude Code; Stop with text typed in the composer leaves the
      composer empty; a queued send after Stop arrives in an empty composer.
