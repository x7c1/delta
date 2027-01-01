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
branch: task/0102-0546-keep-every-refused-board-comment
created_at: 2027-01-01T20:46:12Z
updated_at: 2027-01-01T21:27:30Z
---

# fix(board): keep every refused comment and clear a stale delivery warning

## Overview

Three defects in the board's comment drawer
(`frontend/packages/apps/web/src/features/board/`):

1. **A refused new discussion can lose its text.** When the send of a new
   discussion is refused, `CommentReply.tsx` (`refused`) puts the refused text
   back into the input only when the input is empty. If the person left while
   the send was pending, came back, and typed something else, the refused text
   is dropped. Instead, when the input holds text, append the refused text
   after it, separated by a blank line, so neither is lost. Several sends
   refused in a row must all end up in the input.
2. **"The agent could not be notified" stays until the next send.** The
   outcome is kept in `keptReplies.ts` (`outcomes`) and is shown again when the
   drawer is reopened, even after the agent's reply to that discussion has
   arrived. Clear the not-notified warning when the drawer is closed, or when
   a reply from the agent arrives in that discussion. Keep the refusal message
   (a refused send still says it was refused).
3. **Two board tests time out under load.** One test each in
   `BoardPane.notice-thread.test.tsx` and `BoardPane.resolve.test.tsx` hits the
   5-second test timeout when `make -j4 check` runs on 4 CPUs; alone they pass
   in under a second. Measure where the time goes first, then fix it: split
   what one test verifies, or make operations that do not matter to what is
   being verified cheaper (typing one character at a time where the text
   itself is not under test, say). Do not only raise the timeout, and do not
   reduce what the tests check. Repeat under the same load and confirm they no
   longer fail.

States to cover with tests:

- refused with an empty input → the refused text fills the input (unchanged)
- refused with other text in the input → both texts remain, the refused one
  after a blank line
- two or more sends refused in a row → every text remains
- not-notified warning, drawer closed and reopened → gone
- not-notified warning, agent reply arrives in that discussion → gone
- refusal message after reopening → still shown

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Unit tests cover each state listed in the Overview.
- [x] The two `BoardPane` tests named in the Overview check the same things as
      before and pass in `make -j4 -O check`.

### Before merge (verified outside the check command)

- [x] With the machine loaded by a concurrent `make -j4 -O check`, the two
      `BoardPane` test files run at least 10 times in a row without a
      timeout; the PR states the load and the count.
