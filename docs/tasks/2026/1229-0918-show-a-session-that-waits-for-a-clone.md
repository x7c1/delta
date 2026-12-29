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
branch: task/1229-0918-show-a-session-that-waits-for-a-clone
created_at: 2026-12-29T00:18:01Z
updated_at: 2026-12-29T00:59:23Z
---

# feat(web): show a session that waits for Delta to clone its repository

## Overview

The server can start a session from `owner/repo` that waits while Delta
clones the repository into its home: the session is in the `preparing`
status, `preparation_progress` events report the clone's phase and
percentage on its live channel, sends made meanwhile are queued, and a failed
clone (or a preparation interrupted by a server restart) leaves the session
`failed` with the reason and its sends kept. See `docs/guides/api/sends.md`,
`docs/guides/api/shapes.md` and `docs/guides/api/live-channels.md`.

The page does not know this state yet: a `preparing` session is not shown as
starting, and the progress events are ignored. This change teaches the page to
show such a session. No entry point starts one yet (the Repository and PR
tabs gain that later), so the change is reachable only through the API and
the mock API; it must not change how anything that starts today looks.

## Specification

All under `frontend/packages/apps/web/` unless a path says otherwise.

- **Status.** `preparing` is a starting state everywhere the page treats
  `spawning` as starting: the session list shows it as starting, the composer
  takes sends and shows them queued (as it does for a session still starting),
  and closing or removing it works as for a starting session.
- **Progress.** The session screen of a preparing session shows, where a
  starting session's notice is shown today, "Preparing <owner>/<repo>" with
  the phase and the percentage from the latest `preparation_progress` (no
  percentage before the first event, or when the event carries none). The
  progress comes and goes with the session's status: once the session is
  launched (status leaves `preparing`), it is replaced by today's starting
  notice.
- **Failure.** A preparing session that ends `failed` shows the existing
  failed-session pane, with the reason the server gave, and its Retry and
  Remove. Retry for a session started from a repository sends the same
  new-session request with `repository` (not `workdir`), as Retry does today
  for a workdir start, carrying the failed session's first prompt; say in a
  comment that later queued sends stay with the failed session (a known
  limit the server documents).
- **Mock API.** `@delta/api-mocks` can create a preparing session from a
  `repository` send and drive it: progress events, then either launch or
  failure, so the mock mode and the unit tests can show every state. Keep the
  mock's behaviour consistent with the API docs.
- **Docs.** Describe what the user sees while a session prepares, in the user
  guide where starting a session is described (find it under `docs/guides/`);
  if no such section exists, add a short one beside the session screen's
  description.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Unit tests: a `preparing` session is listed as starting; its screen shows
      "Preparing <owner>/<repo>", then the phase and percentage from progress
      events; a send while preparing shows as queued.
- [x] Unit tests: the screen switches to the starting notice when the session
      leaves `preparing`, and to the failed pane with the server's reason when
      it fails; Retry sends a `repository` new-session request.
- [x] Unit tests or mock-mode e2e: closing a preparing session works as for a
      starting session.
- [x] Nothing about today's `workdir` starts changes (existing tests pass
      unmodified).

## Out of scope

- Entry points (Repository tab, PR tab), the large-repository notice, and the
  trust questions asked before or after cloning.
