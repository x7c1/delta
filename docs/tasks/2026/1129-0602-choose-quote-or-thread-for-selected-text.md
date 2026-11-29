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
branch: task/1129-0602-choose-quote-or-thread-for-selected-text
created_at: 2026-11-29T06:02:02Z
updated_at: 2026-11-29T06:42:02Z
---

# feat(web): choose between quoting and threading text selected in the transcript

## Overview

Today, selecting text in the center pane's transcript always arms a pending
branch: `MessageItem`'s `onMouseUp` handler
(`frontend/packages/apps/web/src/features/transcript/MessageItem.tsx`, around
`handleMouseUp`) reads `window.getSelection()` and calls `onSelectQuote`, and
`TranscriptPane`'s `handleSelectQuote` calls `setBranchOrigin` on the composer
store. This mixes two intents: selecting text to copy it, and selecting text to
branch from it. It also only reacts to a mouse release, so a selection made or
extended with the keyboard (Shift+arrows) is never picked up.

Change it so that selecting text does **not** arm a branch by itself. Instead,
show a small toolbar near the selection with two actions:

- **Quote** — append the selected text as a Markdown quote (each line prefixed
  with `> `) to the composer draft of the active thread.
- **Thread** — arm the pending branch from the selected text, exactly as the
  selection does today (`setBranchOrigin` with the message's uuid and the
  quote).

### Behaviour

- The toolbar appears whenever the document selection is a non-collapsed range
  whose text (trimmed) is non-empty and lies inside one message body of the
  transcript, whether the selection was made with the mouse or the keyboard.
  Track it from the selection itself (for example a `selectionchange`
  listener, debounced or read on the next frame), not from `mouseup` alone, so
  that a selection made or extended with Shift+arrows, Ctrl+Shift+arrows or
  Shift+↓ shows and repositions the toolbar. Do not implement selection
  extension yourself (no `Selection.modify`): the browser's native behaviour is
  relied on.
- It is placed near the selection (for example just above or below the
  selection's bounding rect from `Range.getBoundingClientRect()`), stays inside
  the transcript pane, and follows the selection as it changes. It disappears
  when the selection collapses or leaves the transcript, and after either action
  is taken.
- Both buttons are usable with the mouse and focusable/activatable with the
  keyboard, and have accessible names ("Quote", "Thread"). Pressing a button
  must not lose the selection before its text is read (e.g. prevent default on
  `mousedown` of the toolbar).
- **Quote** inserts into the draft without replacing it. The quote block goes at
  the start of the line after the line the composer's caret is on. If there is
  no newline after the caret, append a newline at the end of the draft first,
  then the quote. If the draft is empty, the quote goes at the start. The quote
  is never inserted in the middle of a line. Put the pure insertion logic in a
  testable function next to `features/composer/insertAtSelection.ts` (the
  caret position comes from the composer's textarea when it has one; fall back
  to the end of the draft when the caret is unknown). After quoting, focus the
  composer with the caret after the inserted quote.
- **Thread** keeps the existing branch-from-quote behaviour unchanged (closed
  sessions still allowed, the pending-branch highlight, the composer's ✕, the
  plain-click dismissal in `TranscriptPane`).
- **Shortcuts**: `Q` (Quote) and `B` (Thread) act on the current selection
  while the toolbar is shown. They are controlled by a new on/off setting in the
  Settings dialog (persisted in `store/settingsStore.ts` like the other
  preferences, with an appropriate category/section), **off by default**,
  because single-letter keys can take over browser or app keybindings. When the
  setting is off the keys do nothing special and the toolbar buttons still
  work. When on, the keys are only taken while the toolbar is shown, with no
  modifier, and not while focus is in an editable element.
- The expanded timeline's ArrowLeft / ArrowRight handler
  (`features/transcript/useTimelineStepNavigation.ts`, the check that currently
  lets Ctrl / Meta / Alt pass) must also let Shift+ArrowLeft / Shift+ArrowRight
  pass, so they extend the selection instead of stepping the timeline.

Update the existing tests and specs that rely on a mouse selection alone arming
the branch (`TranscriptPane.branch-selection.test.tsx`, the e2e-fake
`branch-defer.spec.ts` and `pasted-content.spec.ts`, the e2e
`branch-drill-in.spec.ts`, and any others found by grepping for
`onSelectQuote` / `branchOrigin`) so that they press **Thread** on the toolbar.
Update doc comments that say selecting text emits the quote for branching
(e.g. the `MessageItem` doc comment) and any user-facing documentation under
`docs/` that describes branching from a selection.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Selecting text in a message no longer sets `branchOrigin` by itself; a
      component test asserts that after a selection `branchOrigin` stays
      `null` and the toolbar with "Quote" and "Thread" is shown.
- [x] A component test shows the toolbar for a selection made without any
      mouse event (a programmatic selection followed by `selectionchange`),
      and hides it when the selection collapses.
- [x] Pressing "Thread" sets `branchOrigin` with the message uuid and the
      trimmed selected text, as before, and hides the toolbar.
- [x] Pressing "Quote" leaves `branchOrigin` `null` and changes the active
      thread's draft to contain the selected text as `> `-prefixed lines.
- [x] Unit tests of the quote-insertion function cover: empty draft; caret in
      the middle of a line with a following line (quote lands at the start of
      the next line, the rest of the draft intact); caret on the last line
      without a trailing newline (a newline is appended, then the quote);
      multi-line selections (every line prefixed); unknown caret (end of
      draft).
- [x] The shortcut setting defaults to off; with it off, `Q` / `B` while the
      toolbar is shown change neither the draft nor `branchOrigin`; with it on,
      `Q` quotes and `B` threads; with it on, the keys do nothing while focus
      is in the composer textarea.
- [x] A test of `useTimelineStepNavigation` (or its component) asserts that
      Shift+ArrowLeft / Shift+ArrowRight do not step the timeline and are not
      `defaultPrevented`.
- [x] The existing branch e2e / e2e-fake specs pass with the selection
      followed by a press of "Thread".
- [x] `make check` passes.
