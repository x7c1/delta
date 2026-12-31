---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity, user-experience]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -qE "^\.markdown-body td strong,?$" frontend/packages/apps/web/src/index.css'
assignee: null
branch: task/0101-0350-keep-bold-in-reply-tables-retry-1
created_at: 2026-12-31T18:50:00Z
updated_at: 2026-12-31T19:18:24Z
---

# fix(web): keep bold in reply tables except a first column that is bold in every row

## Overview

Replies render Markdown through `AssistantMarkdown`
(`frontend/packages/apps/web/src/features/transcript/AssistantMarkdown.tsx`),
and `frontend/packages/apps/web/src/index.css` turns every `strong`/`b` inside a
table into normal weight (`.markdown-body th strong, .markdown-body td strong,
…`). The rule exists because Claude tends to bold the whole first column of a
table, which is noise in a dense grid. But it also erases bold that an answer
uses on purpose to make a few cells or rows stand out, so that emphasis is lost.

Narrow the rule:

- **Un-bold only one case.** A table whose first column is bold in every body
  row — every first-column `td` whose whole content is a single
  `strong`/`b` (ignoring surrounding whitespace) — shows that column at normal
  weight. The header row (`thead`/`th`) is not counted when deciding, and the
  header keeps its current look.
- **Everything else stays bold.** Bold in other columns, bold in the first
  column of a table where at least one body row's first cell is not wholly
  bold (including an empty cell), and partial bold inside a cell all render at
  the normal `strong` weight (600) used elsewhere in `.markdown-body`.
- **Lists are unchanged.** The existing rule that de-bolds the leading `strong`
  of a list item (`.markdown-body li > strong:first-child`, …) stays as it is.
- **How.** Deciding "every row" is easiest at render time rather than in CSS:
  for example a small rehype plugin, or the table component override in
  `AssistantMarkdown`, can mark such a table (a class or data attribute) and the
  CSS de-bolds the first column only under that mark. If you choose a pure CSS
  `:has()` selector instead, it must be supported by WebKit (the desktop app
  runs in WebKitGTK and WKWebView) as well as Chromium; say which in the PR.
  Whatever renders board comments through `AssistantMarkdown`
  (`features/board/CommentThreadView.tsx`) gets the same behaviour.
- **No flicker while a reply streams.** The streaming bubble renders the
  growing text through the same component
  (`features/transcript/TranscriptPane.tsx`, `<AssistantMarkdown
  text={streaming.text} />`). While a table is being written, the row being
  typed (`|`, `| **be`, …) parses as a body row whose first cell is not yet
  wholly bold, so a table whose first column is bold in every row would lose
  its mark at each new row and its whole first column would flash between bold
  and normal. Pass the streaming state to `AssistantMarkdown` (a prop) and,
  while streaming, leave the last body row of the last table out of the
  decision. A finished message (`MessageItem.tsx`) and board comments keep the
  definition above exactly, including an empty first cell in the last row.
- **Reproduce first.** Write the tests that show the intended marking (they
  fail on the current code, where nothing marks a table) before changing the
  code.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A frontend test shows a table whose first column is wholly bold in every
      body row marked so that its first column is de-bolded, with the header
      row not counted
- [x] A frontend test shows a table where one body row's first cell is not
      wholly bold (plain text, partial bold, or empty) not marked, so its bold
      stays
- [x] A frontend test shows bold in a non-first column never de-bolded, and a
      list item's leading bold still de-bolded as before
- [x] A frontend test shows a streaming reply whose table has a wholly bold
      first column keeping its mark while the next row is half typed
      (`| **be`), and the same text rendered as a finished message not marked
- [x] `index.css` no longer de-bolds every `strong`/`b` in `th`/`td`; the
      de-bolding applies only under the mark (`! grep -qE '^\.markdown-body td strong,?$' frontend/packages/apps/web/src/index.css` is appended to the check command)
