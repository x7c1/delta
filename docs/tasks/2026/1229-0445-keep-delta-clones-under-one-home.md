---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && grep -q "DELTA_HOME=.*\.delta-dev" scripts/dev.sh && ! grep -q "DELTA_WORKTREE_BASE=\"\${DELTA_WORKTREE_BASE:-" scripts/dev.sh && grep -q DELTA_HOME docs/guides/development/README.md'
assignee: null
branch: task/1229-0445-keep-delta-clones-under-one-home
created_at: 2026-12-28T19:45:11Z
updated_at: 2026-12-28T22:19:46Z
---

# feat(server): keep Delta's own clones under one home directory, and find them by owner/repo

## Overview

Delta is going to clone repositories for the user, so that a first session can
start by picking a repository rather than by registering a clone root and
cloning by hand. Those clones are Delta's own: the user works in worktrees made
from them, not in the clones themselves. This task lays the ground for that,
without changing anything the user sees or how any existing endpoint behaves:

- one directory, Delta's home, holds both Delta's clones and its worktrees;
- the clones there count as clones Delta knows (the Repository tab lists them,
  like the children of a registered clone root);
- the server can resolve `owner/repo` to the clone of that repository in
  Delta's home: the existing clone, or the path a new clone would take.

No endpoint, request or response changes, and nothing starts a clone into
Delta's home yet; a later change adds a session that waits for such a clone.

## Specification

### Delta's home

| | home | clones | worktrees |
|---|---|---|---|
| installed app, `delta-server` | `~/.delta` | `<home>/repos/<owner>/<repo>` | `<home>/worktrees/<name>-<session>` (as now) |
| `make dev` (`scripts/dev.sh`) | `~/.delta-dev` | same | same |

- **One new environment variable sets the home: `DELTA_HOME`.** Its default is
  `$HOME/.delta`, falling back to the temp directory when `HOME` is unset, as
  the worktree base does today. Read and validated the way the other
  `DELTA_*` path variables are (see `backend/crates/apps/delta-server/src/config/`).
- **The worktree base becomes `<home>/worktrees` by default.**
  `DELTA_WORKTREE_BASE` stays and still overrides the worktree base alone; the
  clones stay under the home either way. There is deliberately no variable for
  the clones' directory on its own: two variables for one place invite setting
  one and forgetting the other.
- **`scripts/dev.sh` sets `DELTA_HOME=$HOME/.delta-dev`** (an explicit
  `DELTA_HOME` in the environment wins) instead of setting
  `DELTA_WORKTREE_BASE`, so the dev environment's worktrees land where they do
  today (`~/.delta-dev/worktrees`) and its clones never touch the installed
  app's. An explicit `DELTA_WORKTREE_BASE` still wins for worktrees.
- **Erasing everything** today removes `~/.delta` once it is empty, but only
  when the worktree base is the default (`default_worktree_base_parent` in
  `config/mod.rs`). Keep that behaviour, expressed in terms of the home: the
  home is removed when it is empty and the worktree base is `<home>/worktrees`.
  Erasing everything does not yet remove clones (a later change decides when
  clones go); it must not remove a home that still holds `repos/`.

### Clones Delta knows

- `list_repositories` (`backend/crates/domain/delta-usecase/src/interactor/repository/list_repositories.rs`)
  unions a third source with the two it has: every `<home>/repos/<owner>/<repo>`
  that looks like a git workspace (`<path>/.git` exists), found by scanning two
  levels. It is merged by `identity_key` exactly as the clone-root scan is, with
  no per-clone history until a session runs there. Dot-directories are
  ignored at both levels (the in-progress clone's temporary directory starts
  with a dot).
- The home's `repos/` is not a registered clone root and does not appear in
  `GET /api/clone-roots`. Registered clone roots keep scanning their direct
  children only.
- A missing `<home>/repos` is the normal first-run state and yields nothing, not
  an error.

### Resolving `owner/repo`

A domain operation (on the interactor, beside `clone_repository`) takes an
owner and a repository name and returns where Delta's clone of it is:

- `<home>/repos/<owner>/<repo>` with a flag saying whether a clone is already
  there.
- Owner and name are validated as GitHub names before they are joined into a
  path: a value containing `/`, `..`, a leading `.`, or anything outside
  `[A-Za-z0-9._-]` is refused with an error, so a crafted name cannot reach
  outside `repos/`.
- A path that exists but is not a git workspace is reported as such (an error
  the later change can show), not treated as a clone.
- GitHub names are case-insensitive; the path uses the case the caller gave,
  but an existing directory whose name differs only in case is found and
  returned (so `X7C1/Delta` finds `x7c1/delta`).

Nothing calls it from a route yet; unit tests exercise it.

### Docs

- `docs/guides/development/README.md`: `DELTA_HOME` in the server's
  environment-variable table; `DELTA_WORKTREE_BASE`'s row says it overrides the
  worktree base under the home; the layout note that worktrees stay outside the
  data directory mentions the clones too.
- `docs/guides/development/local-run.md` (two environments): the dev
  environment's home is `~/.delta-dev`.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Config tests: with nothing set the home is `$HOME/.delta` and the
      worktree base `$HOME/.delta/worktrees`; with `DELTA_HOME=/x` they are `/x`
      and `/x/worktrees`; with `DELTA_HOME=/x` and `DELTA_WORKTREE_BASE=/w` the
      worktree base is `/w` and the home `/x`; with no `HOME`, both fall back
      under the temp directory.
- [x] Erase-everything tests: the home is removed when it is empty and the
      worktree base is `<home>/worktrees`; it is kept when it still holds
      `repos/`, and when `DELTA_WORKTREE_BASE` points elsewhere.
- [x] `list_repositories` tests: a clone at `<home>/repos/<owner>/<repo>` is
      listed; a dot-directory at either level and a directory without `.git`
      are not; the same repository found there and under a registered clone
      root, or in session history, is one repository; a missing `repos/`
      yields the existing list unchanged.
- [x] Resolution tests: an existing clone, a not-yet-cloned path, a
      non-git directory at the path, a case-only difference, and each refused
      name form (`a/b`, `..`, `.x`, empty, a space).
- [x] `scripts/dev.sh` sets `DELTA_HOME` to `~/.delta-dev` and no longer
      defaults `DELTA_WORKTREE_BASE` (two greps appended to the check).
- [x] `docs/guides/development/README.md` documents `DELTA_HOME` (a grep
      appended to the check).
- [x] No route, wire type or generated binding changes (`make gen-check`
      passes with no regenerated files, as part of `make check`).

## Out of scope

- Starting a clone into the home, from any route or from the UI.
- Removing clones (when a clone with no sessions goes is decided separately).
- Any change to the Repository tab, the PR tab, Settings or the clone-root
  endpoints' behaviour.
