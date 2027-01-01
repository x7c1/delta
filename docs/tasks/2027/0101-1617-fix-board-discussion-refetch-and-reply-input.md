---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [user-experience, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -q "is not told of it" docs/guides/api/boards.md'
assignee: null
branch: task/0101-1617-fix-board-discussion-refetch-and-reply-input
created_at: 2027-01-01T07:17:53Z
updated_at: 2027-01-01T07:51:49Z
---

# fix(board): refetch discussions across sessions and keep each reply input apart

## Overview

Five shortcomings of a board's discussions, all in the web app's discussion
pane and the code that refetches it, fixed together because they touch the same
code.

1. **A board shown in another session does not pick up a comment or a
   resolve until something else refetches it.** `board_comments_changed`
   carries only the id of the session that made the change, and the page
   refetches only that session's comments
   (`frontend/packages/apps/web/src/data/applySessionEvent.ts`). Unlike the
   board itself, comments have no periodic refetch either. On the event,
   refetch the comments of every board pane the page holds — other sessions'
   included. Do not narrow it by path: the same board can have a different
   path in each session. Update `docs/guides/api/boards.md`, whose bullet
   "another session showing the same board reads the change, but is not told
   of it" describes the old behaviour.
2. **While a reply is being sent, moving to another discussion leaves that
   discussion's input disabled until the response arrives.** The sending state
   is one value shared by every discussion
   (`frontend/packages/apps/web/src/features/board/CommentReply.tsx`,
   `sending`). Keep it per discussion. Responses that arrive out of order must
   not mix a draft or a send's result into another discussion.
3. **Right after sending the first comment, pressing "New discussion" returns
   to the original discussion when the response arrives.** The change event
   switches the view before the response, so the button is clickable for the
   ~0.2 s the server takes to type the notice into the agent. `onSuccess` in
   `CommentReply.tsx` compares the input at send time with the current one as
   `null` to `null` and takes them as the same. Decide by whether the input
   moved elsewhere after the send, not by id, and do not clear what the user
   has started typing in the new input. Reproduce it in a test first: hold the
   response, update the list, press "New discussion", then release the
   response. This shares code with item 2, so fix them together.
4. **A discussion left open after its item disappears from the board can show
   the server's error text in place of its comments.** Loading it receives
   `404 discussion_not_found`
   (`frontend/packages/apps/web/src/features/board/DiscussionView.tsx`). Show
   a sentence saying the item is no longer on the board instead; keep any
   draft as it is.
5. **The reply API function's doc omits the 422 refusals.** Add an empty body
   and `conversation_thread_not_found` to the doc of
   `replyToSessionDiscussion` in
   `frontend/packages/gateway/api-client/src/board-endpoints.ts`.

The states each fix must handle, each with a test:

- item 1: the changed board shown in the acting session, in another session,
  in both, and not shown anywhere (no refetch needed)
- items 2–3: a send in flight while the user stays, moves to another
  discussion, or starts a new discussion; responses arriving in order and out
  of order; a send that fails while the user is elsewhere
- item 4: the open discussion's item removed with and without a draft; any
  other error still shown as before

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A `board_comments_changed` for one session refetches the discussions of
      the same board shown in another session's pane; a test asserts it.
- [x] `docs/guides/api/boards.md` no longer says another session "is not told
      of it" (grep gate appended to `check_command`) and describes the refetch.
- [x] A reply being sent in one discussion leaves another discussion's input
      writable, and out-of-order responses do not move a draft or a result to
      another discussion; tests assert it.
- [x] Pressing "New discussion" after sending the first comment and before its
      response stays on the new discussion and keeps what was typed there; a
      test holding the response reproduces the old bug and passes now.
- [x] A discussion whose item is gone from the board shows a sentence saying
      so instead of the server's error, and keeps the draft; a test asserts it.
- [x] The doc of `replyToSessionDiscussion` names the empty-body and
      `conversation_thread_not_found` 422 refusals.
