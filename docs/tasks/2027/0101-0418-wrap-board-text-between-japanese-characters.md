---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/0101-0418-wrap-board-text-between-japanese-characters
created_at: 2026-12-31T19:18:53Z
updated_at: 2026-12-31T19:35:18Z
---

# fix(board): wrap node labels and notes between Japanese characters, not inside words

## Overview

A board node's label and note are broken into lines by `wrapText` in
`frontend/packages/apps/web/src/features/board/measure.ts` (and `wrapNote`,
which calls it per line). It splits only at whitespace. Japanese text has no
spaces between words, so a label that mixes Japanese and Latin text becomes one
long "word"; the fallback then breaks it character by character wherever the
line happens to fill, which cuts English words and URLs in the middle (`gnom` /
`e.org`) and leaves short leftover lines.

Make line breaking follow the usual rules for mixed Japanese and Latin text:

- **Break opportunities.** A line may break at whitespace (as today), and also
  before and after a CJK character (kanji, hiragana, katakana, full-width
  forms), so Japanese text fills lines without waiting for a space.
- **Kinsoku.** Do not start a line with closing punctuation or small marks
  such as `。`, `、`, `）`, `」`, `』`, `】`, `・`, `ー`, `！`, `？` and their
  ASCII counterparts where they follow CJK text, and do not end a line with
  opening brackets such as `（`, `「`, `『`, `【`. When the next break would
  violate this, move the break so the punctuation stays with its neighbour
  (a line may run slightly short; it must not exceed the width).
- **Latin words and URLs stay whole.** A run of non-CJK, non-space characters
  (an English word, a path, a URL) is broken by characters only when it alone
  is wider than a line, as today.
- **Measurement is unchanged.** Keep using the injected `TextMeasurer` and
  `MAX_TEXT_WIDTH`, so layout and rendering agree; the node sizes that depend
  on the line count follow automatically.
- **Whitespace.** A space at a break is dropped as today; no space is inserted
  where a line breaks between CJK characters.
- **Reproduce first.** Add tests with a deterministic measurer (as the existing
  `measure` tests do) that fail on the current code: a mixed label such as
  `GNOME の拡張は https://extensions.gnome.org で公開する` breaking without
  splitting `extensions.gnome.org`, and Japanese text breaking between
  characters with `。` never starting a line and `「` never ending one.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test shows a Japanese label wider than a line breaking between
      characters, every line within the width, and no line holding only a
      short leftover that the previous line could have taken
- [x] A test shows a mixed Japanese and Latin label keeping an English word
      and a URL whole when each fits on a line
- [x] A test shows closing punctuation (`。`, `、`, `）`, `」`) never starting a
      line and opening brackets (`（`, `「`) never ending one
- [x] A test shows a Latin word wider than a line still broken by characters,
      and space-separated English text wrapping exactly as before
- [x] A test shows a note's explicit line breaks and blank lines kept as
      before (`wrapNote`)
