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
branch: task/1229-0732-remove-unused-delta-clones
created_at: 2026-12-28T22:32:47Z
updated_at: 2026-12-28T23:37:36Z
---

# feat(server): remove a clone in Delta's home once no session uses it and it holds no work

## Overview

Delta keeps its own clones under its home (`<home>/repos/<owner>/<repo>`,
`DELTA_HOME`). They are Delta's, not the user's: the user works in worktrees
cut from them. Left behind, they keep using disk where the user does not look.
This change removes such a clone once no listed session uses it any more and
it holds no work, under one rule shared by the three ways sessions are
removed: a session card's **Remove** (`delete_session`), Settings' **Remove
old sessions** (`prune_sessions` / `remove_sessions`), and **Erase
everything** (`erase_everything`).

The worktree side of a removal already works this way
(`backend/crates/domain/delta-usecase/src/interactor/lifecycle/delete_session.rs`,
`remove_owned_worktree`, reporting into `SessionRemoval` with `DiskItem` and
`KeepReason` in `src/session_removal/`). The clone is one more item of the same
report.

## Specification

### Which clones

- Only a clone under Delta's home, `<home>/repos/<owner>/<repo>`, is ever a
  candidate. A clone the user made — under a registered clone root, or
  anywhere else — is never touched, and git is not asked anything about it.
  Compare paths after resolving them the way the home scan does, so a home
  reached through a symlink still counts.
- A session uses a clone when its `repo_root` is that clone, or its `cwd` is
  the clone itself. Every session Delta still lists counts, closed ones
  included: a closed session can be resumed.
- The clone is considered after the session's own worktree and branch, in the
  same removal: removing the last session that used it is what can free it.

### When a clone is kept

A clone with no session left is removed only when all of these hold, checked
by git in the clone; otherwise it is kept, with the reason in the report:

| Kept because | Check |
|---|---|
| uncommitted changes | `git status --porcelain` (untracked included) is not empty |
| commits on no remote | `git rev-list --branches --not --remotes` is not empty |
| a stash | `git stash list` is not empty |
| a worktree left | `git worktree list` names any worktree besides the clone itself (prune first) |
| another session uses it | as above (only reachable in a bulk removal's ordering) |
| a check failed | any git failure other than the checks' own answers; logged at `warn` |

- A squash-merged pull request's branch whose remote branch was deleted reads
  as "commits on no remote", so such a clone is kept. That is deliberate for
  now; do not try to detect merged pull requests.
- Removing the clone removes the directory recursively, then forgets the
  `~/.claude.json` trust entry for the clone's path, the same way a removed
  worktree's is forgotten (`forget_dir_trusted`). A trust-entry failure is
  reported as a kept trust entry and does not undo the removal.
- An empty `<home>/repos/<owner>` left behind is removed too; `<home>/repos`
  itself and the home are left to the existing erase logic.

### The three removals

- **Remove** (`delete_session`) and **Remove old sessions** report the clone
  like the worktree: removed, or kept with its reason. In a bulk removal, a
  clone kept only because a later session of the same batch still used it is
  settled again once the batch is done, as the worktree is today.
- **Erase everything** removes every candidate clone that holds no work, once
  every session is gone, and reports the kept ones with their reasons, as it
  reports kept worktrees. A home that still holds a kept clone is not removed
  (the existing "remove the home only when empty" rule already gives this).
- Add `DiskItem::Clone(path)` and the new keep reasons to the wire types the
  removal reports already travel in, and regenerate the bindings (`make gen`).
  Keep the existing variants' wire form unchanged.

### The page

`DELETE /api/sessions/{id}` answered `204` with no body, so the page could not
say what was removed. It now answers `200` with what was removed and what was
kept (the same item and reason shapes the bulk removal reports), and the page
reads it. The endpoint's only client is the page served by the same binary, so
the change of shape is made in one step.

- The notice after a session card's **Remove** names the worktree and the
  branch today; it also names the clone when one was removed or kept, with
  the reason when kept. Same for the result of **Remove old sessions** and
  **Erase everything**, wherever they list kept worktrees.
- Copy: "Removed the clone of `<owner>/<repo>`" / "Kept the clone of
  `<owner>/<repo>`: <reason>", with reasons worded like the existing worktree
  ones ("it has uncommitted changes", "it has commits on no remote", "it has a
  stash", "a worktree still uses it", "another session uses it").

### Docs

- `docs/guides/api/` where the removal results and `DiskItem` are described.
- The user guide section on removing sessions (find it under `docs/guides/`):
  clones under Delta's home go when no session uses them and they hold no
  work; a user's own clones are never touched; picking the same repository
  again after the last session went clones it again.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Domain tests: removing the last session that used a clone under the home
      removes the clone and forgets its trust entry; a clone still used by
      another listed session (closed included) is kept; a clone outside the
      home (clone root, elsewhere) is never touched; each keep reason in the
      table yields its `KeepReason` and keeps the clone; a git failure keeps
      it with `Failed`.
- [x] A bulk removal where two sessions of the batch share a clone removes it
      once both are gone; Erase everything removes clean clones and reports
      kept ones.
- [x] An empty owner directory left by the removal is removed; the home and
      `repos/` are not removed by this code.
- [x] Wire types carry the clone item and the new reasons; `make gen-check`
      passes with the regenerated bindings committed.
- [x] Frontend tests: the Remove notice and the bulk/erase results name a
      removed clone and a kept clone with its reason.

## Out of scope

- Detecting merged pull requests to remove more clones.
- Cloning into the home (a separate change starts sessions that wait for a
  clone).
