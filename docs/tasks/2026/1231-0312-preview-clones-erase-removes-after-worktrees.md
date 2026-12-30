---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -rqF "erase would remove that worktree (a clean one) first" docs/guides/'
assignee: null
branch: task/1231-0312-preview-clones-erase-removes-after-worktrees
created_at: 2026-12-30T18:03:34Z
updated_at: 2026-12-30T19:08:46Z
---

# fix(storage): list the clones Erase everything removes once their clean worktrees go

## Overview

Erase everything's confirmation shows the Delta clones it will settle, from
`GET /api/storage/delta-clones`
(`backend/crates/apps/delta-server/src/api/storage_delta_clones.rs`), which
answers from `preview_delta_home_clones` in
`backend/crates/domain/delta-usecase/src/interactor/repository/delta_clone_removal.rs`.
The preview asks git about each clone with `GitWorktree::clone_work`
(`backend/crates/domain/delta-usecase/src/ports/git_worktree.rs`) **before
any worktree is removed**, but the erase itself
(`interactor/routing/erase_everything.rs`) removes the session worktrees
first and only then asks `clone_work`. So a clone whose only worktrees are
clean ones the erase removes is shown in the middle group ("stays while one
of its worktrees does", `KeepReason::WorktreeLeft`) although erasing
usually removes it. The pull request that added the preview named this
limit in its description.

Make the preview answer as the erase will settle the clone:

- Add to the `GitWorktree` port a way to ask a clone's work **leaving out
  the worktrees the erase will remove** (for example a `clone_work` variant
  that takes the worktree paths to disregard, or that reports the linked
  worktrees so the usecase can set those aside). Keep the existing
  `clone_work` behaviour for the erase's own check after removal. Implement
  it in the git gateway and in every fake / test double of the port.
- Decide which worktrees the erase will remove by the same rule the erase
  uses (read `erase_everything.rs`; a worktree the erase would keep, such
  as a dirty one if it keeps those, must still keep its clone in the middle
  group). Share that rule between the erase and the preview rather than
  copying it, so the two cannot drift.
- **The erase itself must settle such a clone as the preview says.** When a
  clean session worktree and a clean leftover worktree (one with no session
  row) under the worktree base are both made from the same Delta clone, the
  erase's step that removes sessions asks `clone_work` after removing the
  session's worktree, gets `CloneWork::Worktree` because the leftover is still
  there, and records the clone in `report.kept` as `WorktreeLeft`. The step
  that removes leftover worktrees then removes the leftover, but
  `remove_unused_delta_clones` in `interactor/routing/erase_everything.rs`
  treats every clone in `report.kept` as settled and skips it, so the clone
  stays and is reported as kept for a worktree that no longer exists, while
  the preview lists it as removed. Ask such a clone again once the leftover
  worktrees are gone (for example, do not treat a clone kept for
  `WorktreeLeft` as settled in `remove_unused_delta_clones`, and replace its
  kept entry with what the second ask finds), and cover it with a usecase
  test of the erase.
- The preview stays read-only: it removes nothing and changes no worktree
  registration beyond what `clone_work` already prunes.
- Update the docs that describe the preview and its limit (the API guide for
  `GET /api/storage/delta-clones` under `docs/api/`, the install guide's
  Erase everything text, and any code comment stating the limit) so none still
  says clean-worktree clones appear in the middle group. Update the mock API
  (`frontend/` mock handlers for the endpoint) only if its answer depends
  on this rule.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A usecase test shows a Delta clone whose only worktrees are clean
      session worktrees the erase removes listed by the preview among the
      clones to remove, and the existing test
      `the_erase_preview_lists_delta_clones_as_the_erase_settles_them` (or
      its successor) still shows the other groups as before
- [x] A usecase test of the erase shows a clone whose clean session worktree
      and clean leftover worktree are both removed is removed itself, not
      reported as kept for `WorktreeLeft`
- [x] A usecase test shows a clone with a worktree the erase keeps still
      listed in the middle group (`WorktreeLeft`)
- [x] The git gateway's implementation of the new port method has a test
      against a real temporary repository with a linked worktree, showing the
      disregarded worktree no longer counts as work and an undisregarded one
      still does
- [x] The API guide no longer says the preview lists a clean-worktree clone as
      following its worktrees: `grep -rqF "erase would remove that worktree
      (a clean one) first" docs/guides/` finds nothing (the gate in
      `check_command`; that sentence in `docs/guides/api/settings.md` under
      `GET /api/storage/delta-clones` describes the old limit, so rewrite it
      to say what the preview now answers)
