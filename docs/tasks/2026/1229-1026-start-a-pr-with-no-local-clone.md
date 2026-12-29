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
branch: task/1229-1026-start-a-pr-with-no-local-clone
created_at: 2026-12-29T01:26:23Z
updated_at: 2026-12-29T02:13:28Z
---

# feat: start a session on a pull request with no local clone straight from the PR tab

## Overview

The PR tab of the new-session screen
(`frontend/packages/apps/web/src/features/new-session/tabs/PRTab.tsx`) marks a
pull request whose repository has no clone on this machine "No local clone"
and asks the person to pick or type a clone root and clone it before they can
start. The server can now start a session from `owner/repo` on a branch and
clone the repository into Delta's home meanwhile (`repository` with a
`use_remote_branch` start point in a new-session send,
`docs/guides/api/sends.md`), asks whether to trust the repository before
cloning (`POST /api/launch-trust` with `repository`), and, after the clone,
asks about the branch's own agent-settings changes from its merge base with
the default branch. This change uses that path for such rows, so every row
starts the same way.

## Specification

### Page

- Rows without a local clone look and behave like the others: no "No local
  clone" marker and no clone-root panel. Picking one and sending starts a
  new-session send with `repository` (the PR's repository) and the PR's head
  branch as a `use_remote_branch` start point, plus `pull_request_number`, as
  rows with a clone already send with `workdir`.
- Before sending, the page asks the launch-trust question for the repository
  (as `confirmLaunchTrust.ts` does for a workdir today): confirming sends with
  the repository-trust confirmation, cancelling sends nothing. Rows with a
  clone keep today's question and flow exactly.
- After the clone, when the server reports that the branch's own agent
  settings need confirming (`agent_settings_confirmation_required` event,
  `agent_settings_confirmation` on the session row), the session screen shows
  the diff with **Start** and **Don't start**, which call
  `POST /api/sessions/{id}/agent-settings/confirm` (with the commit shown)
  and `.../refuse`. It is shared with every start from a repository; see below.
- When a clone will be needed and the repository is 500 MB or more, show the
  same large-repository notice near the composer as the Repository tab does
  ("This repository is large (about 1.8 GB), so the first setup takes a
  while."). The size comes with the PR search: add `repository { diskUsage }`
  to the PR search's GraphQL query in the `gh` gateway and carry it on the
  wire `PullRequest`; use the shared notice below.
- Remove the clone-root picking and cloning code the PR tab no longer uses,
  and its tests; keep the Settings clone-root management and
  `POST /api/repositories/clone` (other callers may still use it — check, and
  remove only what nothing uses).

### Shared with the PR tab change

A change to the PR tab is made at the same time and needs the same two pieces. To keep the two
changes from colliding, put them exactly here, with these names, and keep them free of anything
tab-specific:

- the large-repository notice: `frontend/packages/apps/web/src/features/new-session/LargeRepositoryNotice.tsx`,
  `export function LargeRepositoryNotice({ diskUsageKb }: { diskUsageKb: number })`, rendering nothing below
  500 MB (`500 * 1024` KB), with the threshold exported as `LARGE_REPOSITORY_KB`;
- the agent-settings confirmation on the session screen (diff, **Start**, **Don't start**, calling
  `POST /api/sessions/{id}/agent-settings/confirm` with the commit shown and `.../refuse`), in
  `frontend/packages/apps/web/src/features/session-start/AgentSettingsConfirmation.tsx`, shown wherever the
  session screen shows a starting session when its row has `agent_settings_confirmation`.

### Docs

- `docs/guides/api/workdirs.md` (`GET /api/prs` gains the size),
  `docs/guides/api/sessions.md` if the confirm/refuse use changes anything
  there, and the user guide's PR tab description.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Gateway test with canned `gh` output: the PR search carries each
      repository's `diskUsage`; the wire `PullRequest` has it; bindings
      regenerated (`make gen-check`).
- [x] Page tests: a row without a clone shows no "No local clone" marker or
      clone-root panel; sending from it asks the trust question and then sends
      `repository`, `use_remote_branch` with the head branch, and
      `pull_request_number`; cancelling the question sends nothing; a row with
      a clone sends `workdir` exactly as before.
- [x] Page tests: the large-repository notice shows for a needed clone of
      500 MB or more and not otherwise.
- [x] Page tests: a session reporting `agent_settings_confirmation` shows the
      diff; Start calls confirm with the commit shown; Don't start calls
      refuse.
- [x] No code left that only the removed clone panel used (typecheck and lint
      with unused-code rules pass).

## Out of scope

- The Repository tab's list and search.
