---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, user-experience, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! git grep -qn "remove_unused_delta_clone" -- backend/crates/domain/delta-usecase/src/interactor/lifecycle backend/crates/domain/delta-usecase/src/interactor/routing/prune_sessions.rs'
assignee: null
branch: task/0101-1503-keep-delta-clones-until-removed-from-storage
created_at: 2027-01-01T06:03:26Z
updated_at: 2027-01-01T07:16:48Z
---

# feat(storage): keep Delta's clones when sessions are removed, and remove them from Storage

## Overview

Delta clones a repository the user picks into its home
(`<home>/repos/<owner>/<repo>`, `DELTA_HOME` defaulting to `~/.delta`). Today,
when the last listed session using such a clone is removed and the clone
holds no work, the removal takes the clone with it
(`remove_unused_delta_clone` in
`backend/crates/domain/delta-usecase/src/interactor/repository/delta_clone_removal.rs`,
called from a single removal in `interactor/lifecycle/delete_session.rs`, from
"Remove old sessions" in `interactor/routing/prune_sessions.rs`, and from
"Erase everything" in `interactor/routing/erase_everything.rs`).

That assumes nothing outside Delta points into its clones, and the assumption
does not hold: a user's dotfiles repository, cloned by Delta, had
`~/.config/home-manager` and similar symlinks pointing into the clone. The
work was pushed, so removing the session from the list removed the clone and
broke the user's environment. Symlinks could be searched for, but paths
written in configuration files, scripts and scheduled jobs cannot, so the
only safe rule is that Delta never removes a clone on its own.

Change the behaviour as follows.

1. **Removing sessions keeps the clone.** A single removal (the card's
   "Remove", `DELETE /api/sessions/{id}`) and "Remove old sessions" no longer
   remove Delta's clone. Cleaning up the session's worktree and branch stays
   as it is. Drop the clone from their responses and from the notices the
   browser shows after a removal (e.g. `removed_clones` in the prune response
   and the "Removed the clone of …" text), rather than leaving fields that are
   always empty. Update the response shapes, the generated wire bindings
   (`make gen`) and the frontend together.
2. **Storage lists Delta's clones and removes one at a time.** In Settings →
   Storage, add a block listing every clone under Delta's home: the
   repository (`<owner>/<repo>`), the path, its size on disk, and, when it
   cannot be removed, why. Show the list before the sizes are known; sizes may
   arrive afterwards (e.g. a separate request or a later field), so a large
   clone does not hold the list back. Each removable row has a remove action
   that opens a confirmation first. The confirmation says that anything
   referring to this path — symlinks, settings, scripts — will break, and that
   files git ignores are removed too; when the clone has ignored files, it
   says there are some.
3. **Whether a clone can be removed uses the existing checks.** A clone
   cannot be removed while a listed session uses it (closed sessions and
   sessions still waiting for the clone included), a worktree is still made
   from it, it has uncommitted changes, commits on no remote, or a stash —
   the conditions `remove_unused_delta_clone` and `GET
   /api/storage/delta-clones` already evaluate. The removal endpoint checks
   all of them again right before removing, so a session or a change made
   while the confirmation was open keeps the clone, and the response says why.
4. **The removal endpoint only removes a listed clone.** The request names the
   clone by its path (or an identifier from the list); a path that is not one
   of Delta's clones as the list resolves them — a clone of the user's, a path
   outside `<home>/repos/`, a symlink out of it, a path with `..`, a path that
   does not exist — removes nothing and is refused. Removing a clone still
   forgets the trust recorded for that path, as today.
5. **"Erase everything" keeps today's rule** (it removes the clones that hold
   no work, since it is meant to remove everything Delta made). Its preview
   adds the same warning as the confirmation above: anything referring to a
   listed clone's path will break.
6. **Only Delta's own clones.** Clones the user made (under a registered clone
   root, or anywhere else) are never listed, asked about, or removed.
7. **Documents and comments.** Update `docs/guides/api/sessions.md`,
   `docs/guides/api/settings.md`, `docs/guides/security.md`, the user-facing
   guide text that describes clone removal, and every code comment that
   describes the old rule (the module docs of `delta_clone_removal.rs`,
   `delete_session.rs`, `prune_sessions.rs`, `erase_everything.rs`, and any
   other comment saying a session's removal takes its clone).

The states a clone can be in when the Storage removal fires, each of which
needs a test at the usecase or API level:

- no listed session uses it and it holds no work → removed, trust forgotten
- a listed session (open, closed, or waiting for the clone) uses it → kept
- a worktree is still made from it → kept
- uncommitted changes / commits on no remote / a stash → kept, each with its
  reason
- git cannot be asked → kept with the failure reason
- the path is not one of Delta's clones (user clone, outside `repos/`,
  symlink out, `..`, missing) → refused, nothing removed
- it became used between listing and removing → kept (the re-check)

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Removing a session (single removal) whose Delta clone holds no work and
      is used by no other session leaves the clone on disk; a usecase test
      asserts it, including a clone with a symlink from outside pointing into
      it (the clone and the symlink's target remain).
- [x] "Remove old sessions" leaves Delta's clones on disk; a test asserts it,
      and the prune response and its wire binding no longer carry removed
      clones.
- [x] Neither `interactor/lifecycle/` nor `routing/prune_sessions.rs` calls
      `remove_unused_delta_clone` (grep gate appended to `check_command`).
- [x] A Storage API lists Delta's clones with repository, path, and the reason
      a clone cannot be removed, and provides sizes without making the list
      wait for them; tests cover the list, and that a clone of the user's is
      not listed.
- [x] A Storage API removes one listed clone after re-checking every
      condition; tests cover each state listed in the Overview, including the
      refused paths removing nothing and the trust record being forgotten on a
      successful removal.
- [x] "Erase everything" still removes Delta's clones that hold no work (its
      existing tests still pass unchanged in that respect).
- [x] The Storage section shows the clone list, a confirmation naming the
      breakage of outside references and the removal of ignored files (and
      that ignored files exist when they do), and disables removal with the
      reason for a clone that cannot be removed; frontend tests cover these.
- [x] The Erase everything preview carries the outside-reference warning; a
      frontend test asserts it.
- [x] `docs/guides/api/settings.md` documents the new endpoints, and
      `docs/guides/api/sessions.md` no longer says a session's removal
      removes its clone.

### Before merge (verified outside the check command)

- [x] With `make dev`, a session started on a repository Delta cloned, a
      symlink under a scratch directory pointing into the clone, then the
      session removed with "Remove": the clone and the symlink's target
      remain, and the clone appears in Settings → Storage, where removing it
      after the confirmation removes it.
