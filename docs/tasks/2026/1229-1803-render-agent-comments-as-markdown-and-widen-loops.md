---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint check-e2e && grep -rq "AssistantMarkdown" frontend/packages/apps/web/src/features/board/ && grep -rqE "const LOOP_OUT = (1[2-9]|2[0-4]);" frontend/packages/apps/web/src/features/board/'
assignee: null
branch: task/1229-1803-render-agent-comments-as-markdown-and-widen-loops
created_at: 2026-12-29T18:03:00Z
updated_at: 2026-12-29T18:47:51Z
---

# feat(board): render the agent's comments as Markdown, and make a loop's arrow visible

## Overview

Two small fixes to the board pane, both found while using it.

**The agent's comments are shown as raw text.** `CommentView` in
`frontend/packages/apps/web/src/features/board/CommentThreadView.tsx` renders
every comment body in a `<p className="whitespace-pre-wrap ...">`, so an agent
comment that uses Markdown (`**bold**`, lists, inline code, links) shows its
asterisks and backticks. The conversation pane renders the same agent's prose
through `AssistantMarkdown` (`frontend/packages/apps/web/src/features/transcript/AssistantMarkdown.tsx`),
the single source of truth for how assistant text is displayed. Render a
comment whose `author` is `agent` through `AssistantMarkdown`, so it looks the
way the agent's messages do in the conversation pane. Keep the person's
comments exactly as typed (plain text, line breaks preserved), as the
conversation pane does for the person's messages. Keep the `data-comment-body`
marker on the element holding the body for both authors, since tests read the
body text through it (`BoardPane.comments.test.tsx`). Check that the Markdown's
own block margins fit inside the comment bubble without doubling the bubble's
padding; adjust the bubble's styling if the first or last block adds space.

**A loop's arrow shows almost no line.** An edge from a node to itself is drawn
by `loopRoutes` in `frontend/packages/apps/web/src/features/board/loops.ts` as
a small loop beside its node. It runs `LOOP_OUT` (10 px) out from the node, and
the 8 px arrowhead at its end leaves only about 2 px of the horizontal segment
visible, so it does not read as an arrow going back into the node. Widen
`LOOP_OUT` to about 16 px. The room a layout keeps for loops is computed from
the same constant (`loopsOf`, `reachOf`), so nested loops and their labels stay
apart; update any test that pins the old distances.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] An agent comment's body is rendered through `AssistantMarkdown` (the
      grep for `AssistantMarkdown` under `features/board/` in `check_command`),
      and a unit test shows an agent comment with `**bold**` rendered as
      `<strong>` and without the asterisks
- [x] A unit test shows a person's comment containing `**bold**` and a line
      break rendered as typed: the asterisks stay and no `<strong>` appears
- [x] The body text of both authors is still found through
      `[data-comment-body]`, and the existing board comment tests pass
- [x] `LOOP_OUT` in `loops.ts` is between 12 and 24 px (the grep in
      `check_command`), and the loop tests pin the new distances

### Before merge (verified outside the check command)

- [x] In mock mode (`make mock`) in Chromium, a board with an agent comment
      using bold, a list and inline code shows them formatted inside the bubble
      with no extra space above or below, and a node's self-loop shows a
      horizontal line beyond its arrowhead — checked from screenshots
