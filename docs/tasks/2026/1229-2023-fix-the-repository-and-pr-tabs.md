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
branch: task/1229-2023-fix-the-repository-and-pr-tabs
created_at: 2026-12-29T20:23:00Z
updated_at: 2026-12-29T21:36:01Z
---

# fix: close the gaps in starting a session from the Repository and PR tabs

## Overview

The Repository tab and the PR tab start a session from a GitHub repository or
pull request, cloning it under Delta's home when there is no local clone. Six
gaps are left in that flow. Fix all six in this change.

1. **`gh` is never checked again after a failure.** `check_auth` in
   `backend/crates/gateway/gh-cli/src/gh.rs` remembers its answer for the
   server's lifetime, `false` included. Once `gh` was missing or logged out,
   the PR tab and the Repository tab keep asking the person to restart Delta
   even after they install `gh` or run `gh auth login`. Keep remembering a
   success, but check again after a failure (on the next request), and change
   the tabs' guidance so it no longer asks for a restart.
2. **A pull request from a fork fails only after the clone.** Its head branch
   lives in the fork, so the clone of the base repository cannot check it out,
   and the session fails once the clone has finished. This is known when the
   person picks the row. Tell the person when they pick a fork's pull request
   that it cannot be started, before any clone begins, and do not start it.
   Do not fetch `refs/pull/N/head` instead: even when it can be fetched, the
   session could not push to the fork's branch.
3. **The trust confirmation does not name the repository.** When a session
   starts from a repository or a pull request, the trust dialog
   (`frontend/packages/apps/web/src/features/launch-trust/LaunchTrustDialog.tsx`)
   receives only the `LaunchTrustResponse`, so it cannot say which repository
   is being trusted. The PR tab mixes pull requests from several repositories,
   so the person cannot check what they are trusting. Pass the repository
   (`owner/repo`) to `ask()` in `launchTrustStore.ts` and name it in the
   dialog.
4. **A failed repository list turns local GitHub rows into clone requests.**
   The Repository tab and the PR tab find the person's local clone of a GitHub
   repository through the repository list. When that list fails to load, a row
   that does have a local clone is sent as a repository send, so Delta may
   clone it again under its home. When the list has not loaded, do not send a
   row that may have a local clone as a repository send; wait for the list or
   say why the row cannot start yet.
5. **A repository whose name starts with `.` cannot be started.** The send
   refuses a leading `.` (`check_github_name` in
   `backend/crates/domain/delta-usecase/src/interactor/repository/delta_clones.rs`)
   because a leading `.` marks a clone still being assembled under Delta's
   home. Organisations commonly have a `.github` repository. Mark a clone in
   progress in a way no GitHub name can take, so `.`-prefixed names are
   accepted, and let the Repository tab start such a row (it currently
   disables it with a reason). Clones in progress that an earlier version left
   under the old marker must still be recognised and cleaned up as before.
6. **A pasted URL with an upper-case scheme is refused.** Pasting
   `HTTPS://github.com/owner/repo` makes the lookup answer `400`, and Retry
   cannot fix it: `strip_github_host` in
   `backend/crates/domain/delta-usecase/src/repository_ref.rs` strips only a
   lower-case scheme and `www.`, while the page matches case-insensitively.
   Accept the scheme and host in any case on the server, matching the page.

After changing `delta-wire` types, run `make gen` and commit the regenerated
bindings. Update the user-facing guides under `docs/guides/` where they
describe these behaviours.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test shows the `gh` check runs again after a failed check, and a
      success is still remembered; the tabs' guidance no longer asks for a
      restart (a web test pins the new text)
- [x] A web test shows picking a fork's pull request tells the person it
      cannot be started and sends nothing
- [x] A web test shows the trust dialog naming the repository of a session
      started from a repository and from a pull request
- [x] A web test shows that, while the repository list has failed or not
      loaded, a GitHub row that may have a local clone is not sent as a
      repository send
- [x] Tests show a repository named `.github` is accepted by the send and
      cloned, that a clone in progress is still told apart from a finished
      one, and that a clone in progress under the old marker is still
      recognised
- [x] A test shows `HTTPS://GitHub.com/owner/repo` and
      `https://WWW.github.com/owner/repo` resolve to `owner/repo`
- [x] The generated wire bindings are up to date (`make gen-check`, part of
      `make check`)
