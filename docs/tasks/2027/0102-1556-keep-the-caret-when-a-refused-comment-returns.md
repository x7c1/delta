---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/0102-1556-keep-the-caret-when-a-refused-comment-returns
created_at: 2027-01-02T06:56:10Z
updated_at: 2027-01-02T07:13:29Z
---

# fix(board): keep the caret where it is when a refused comment comes back into the input

## Overview

In the board's comment input
(`frontend/packages/apps/web/src/features/board/CommentReply.tsx`), a refused
send puts its text back into the input of its own discussion
(`restoreRefusedReply`), after a blank line when that input has taken text
since the send. When the refusal arrives while the person is typing in that
input, the controlled textarea's value changes from outside the keystroke, and
React moves the caret to the end. What the person types next lands after the
restored text instead of where they were typing.

Keep the caret (the selection range) where it was when the value changes from
outside a keystroke: remember the selection before the restored text goes in,
and put it back after the value changes, adjusted for text inserted before it
(the restored text is prepended or appended according to how
`restoreRefusedReply` combines it today — keep that combination unchanged, and
adjust the selection by what was inserted before the caret, if anything). Do
nothing when the input does not have the focus. Update the component's doc
comment if it describes the behaviour.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A component test types into the input, lets a refusal of an earlier send
      come back while the input has the focus and a caret in the middle of the
      text, and asserts that the selection is unchanged relative to the text
      typed, and that the next typed character lands at that caret.
- [x] `make -j4 -O check` passes.
