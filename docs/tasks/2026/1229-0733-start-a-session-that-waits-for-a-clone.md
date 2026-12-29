---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity, schema-design]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1229-0733-start-a-session-that-waits-for-a-clone
created_at: 2026-12-28T22:33:54Z
updated_at: 2026-12-28T23:44:24Z
---

# feat(server): start a session from owner/repo that waits for Delta to clone the repository

## Overview

So that a first session can start by picking a repository, with no clone root
and no clone made by hand, the server learns to start a new session from
`owner/repo`: the first send creates the session at once, Delta clones the
repository into its home (`<home>/repos/<owner>/<repo>`, resolved by the
existing `locate_delta_clone`) when it is not there yet, and the session is
launched in a worktree off the default branch once the clone is ready. This
task is the server side only. The page does not offer this start yet; a later
change adds the entry points and the session screen's view of it. Nothing the
page does today changes.

Read first:

- `docs/guides/api/sends.md` — `POST /api/sends` with `new_session: true`, the
  path this extends.
- `backend/crates/domain/delta-usecase/src/interactor/repository/clone_repository/`
  — today's clone job: assembled in a temporary sibling and renamed into
  place, joined by a second request for the same destination, announced on the
  event seam. Reuse it (with the home as the destination root) rather than
  writing a second clone path.
- `backend/crates/domain/delta-usecase/src/interactor/repository/delta_clones.rs`
  — `locate_delta_clone`.
- `backend/crates/domain/delta-model/src/session_status.rs` — the session
  lifecycle (`Spawning`, `Active`, `Ended`, `Failed`).

## Specification

### Starting

- `POST /api/sends` with `new_session: true` accepts `repository: { "owner":
  …, "name": … }` in place of `workdir`. Exactly one of the two is required;
  both, or neither, is a `400`. With `repository`, `worktree` may be omitted
  and defaults to `{ "start_point": { "kind": "head" } }` on the clone's
  default branch; a `remote_branch` / `use_remote_branch` start point is
  accepted too (a later change starts pull requests this way).
- When the clone is already in the home, the send behaves exactly as a
  `workdir` send whose `workdir` is the clone (worktree off it), with no
  waiting state.
- Otherwise the session row and its `main` thread are created at once, as for
  any new-session send, and the response is the same `201` with the `Send`; the
  session is in a new state, **preparing**: it waits for the clone and has no
  agent yet. The clone job starts (or is joined, when another session already
  waits for the same repository).
- A repository with no commit (no default branch) cannot give a worktree:
  answer `409` with a code of its own before creating anything.

### While preparing

- Progress: the clone's progress (git's phases and percentage, as far as `gh
  repo clone` / `git clone --progress` reports it) is published on the
  session's live channel as an event of its own, and the session's state in
  `GET` responses says it is preparing. Throttle progress events (no more
  than a few a second).
- Sends made to the session while it prepares are queued, in order, as sends
  to a not-yet-bound session already are, and delivered from the first once the
  agent binds.
- Cancel (close, or remove, the session while it prepares): when no other
  session waits for the same clone, the clone job stops and its temporary
  directory is removed; otherwise the clone goes on. The session ends up as a
  closed or removed session like any other.
- Failure: a clone that fails (network, authentication, repository gone, disk)
  puts the session in `Failed` with the reason, keeping every queued send. A
  retry (the existing retry of a failed launch, extended) starts the clone
  again and, once it is ready, launches as above.
- Server restart: a session found preparing at startup is put in `Failed` with
  a reason that says preparation was interrupted, keeping its sends. Nothing
  resumes a clone on its own; only a retry does.

### Once the clone is ready

- The worktree is cut from the clone exactly as for a `workdir` send with a
  worktree, the launch-trust rule applies as it does today, and the queued
  sends are delivered. A launch-trust check that needs the user's confirmation
  is reported the way a launch that needs it is today; a later change decides
  how the page asks before cloning and after.

### Storage and wire

- The preparing state and the repository a session waits for persist in the
  session row (a migration step; see `docs/guides/compatibility.md` for when a
  step may be destructive — this one must not be). The wire `Session` shape
  carries the state; the new progress event and the new request field are in
  `delta-wire`, with the bindings regenerated (`make gen`).
- Document the new field, state, event and error code in
  `docs/guides/api/sends.md`, `docs/guides/api/shapes.md` and
  `docs/guides/api/live-channels.md`.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Request validation: `repository` and `workdir` together or neither is a
      `400`; a repository with no default branch is a `409` with its own code
      and creates nothing.
- [x] With the clone already in the home, the send launches a worktree off it
      with no preparing state.
- [x] Without it, the session is created preparing, the clone job starts, and
      a second session for the same repository joins the same job.
- [x] Sends made while preparing are delivered in order once the agent binds.
- [x] Cancelling the only waiting session stops the clone and removes its
      temporary directory; cancelling one of two waiting sessions leaves the
      clone running for the other.
- [x] A failed clone leaves the session `Failed` with the reason and its
      sends; a retry clones again and launches.
- [x] A session found preparing at startup becomes `Failed` with the
      interrupted reason and keeps its sends; no clone starts by itself.
- [x] The migration step is not destructive and the existing migration tests
      pass; `make gen-check` passes with the regenerated bindings committed.

## Out of scope

- Any page change (entry points, the session screen's progress, notices).
- The large-repository notice and the repository list and search.
- Removing clones (already handled by the clone-removal rule).
