---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1229-0608-bring-a-question-card-into-view
created_at: 2026-12-28T21:08:17Z
updated_at: 2026-12-28T21:54:02Z
---

# fix(transcript): bring a question card into view above the composer, and let fake scenarios wait for the answer

## Overview

The fake-mode e2e `ask-user-question-multi.spec.ts` failed under the load of
`make -j4 check`: the click on the question card's submit button was
intercepted by the floating composer and its "In progress" strip, and the
button kept moving. Run alone it passes. Two causes were found.

**An app defect.** A question card at the end of the transcript arrives as a
live notice. The transcript's stick-to-bottom logic
(`frontend/packages/apps/web/src/features/transcript/useStickToBottom.ts`)
reacts only to messages, sends and streaming, so the card opened below the
scrolled-to position. In the same frame the floating composer overlay shrank,
the browser clamped the scroll position, and that scroll event was read as the
user scrolling away, which switched sticking off. The submit button ended up
under the composer, and because the covered strip counts as visible, scrolling
it "into view" did not move it. A person sees the same thing: a card asking
for their answer, half hidden under the composer.

A fix for this is prepared as a patch at `.tmp/stick-card.patch` in the
working directory (ignored by git). Apply it first, then review and continue
from it:

```sh
git apply .tmp/stick-card.patch
```

It:

- observes the tail cards' block (`TranscriptTailCards.tsx`) with a
  ResizeObserver keyed by the cards' request IDs: the first observation
  reveals the card, later ones follow its size changes;
- adds `revealTail` to `useStickToBottom.ts`, which always brings a newly
  arrived card into view, as the user's own send does, and `restick`, which
  follows a card that changes size only while sticking;
- gives the transcript body `scroll-padding-bottom` equal to what the
  overlay covers (`useBottomOverlayReserve.ts`, `TranscriptPane.tsx`), so
  focus, find and clicks keep targets above the composer;
- adds three tests to `TranscriptPane.bottom-reserve.test.tsx`.

Behaviour change, deliberate: a question card that arrives while the user is
reading older messages scrolls the transcript to the bottom. The card blocks
the agent until it is answered, so it is brought into view like a permission
request, not left below. No guide under `docs/guides/` describes the
transcript's scrolling, so the behaviour is written where it is implemented,
in the doc comment of `revealTail`.

**A race in the fake scenarios.** `backend/crates/apps/fake-claude`'s
scenarios `ask-user-question*.json` resolve the question after a fixed
`delay 1500`, a timer racing the test's clicks: under load the card was
seen to clear before the clicks in 1 run of 18. No existing fake step can
wait for the answer (arrow keys break its decoder, and an empty Enter is
ignored). Add a step to fake-claude that waits until the answer reaches the
pane (an `await_answer`-style step; name it after the existing steps'
conventions), use it in place of the delay in every `ask-user-question*`
scenario, and document it where the scenario steps are documented.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Unit tests show a question card arriving at the tail is scrolled fully
      above the composer overlay, also when the overlay shrinks in the same
      frame, and that a card growing while the view sticks stays in view.
- [x] fake-claude has a step that waits for the question's answer, with a
      test, and a test that loads every `ask-user-question*` scenario shows
      none resolves the question on a timer.
- [x] The fake-mode e2e suite, including every `ask-user-question*` spec,
      passes under `make -j4 -O check`, with no test skipped, retried or
      given a longer timeout to pass.
