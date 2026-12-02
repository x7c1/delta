---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check"
assignee: null
branch: task/1202-0845-refuse-to-nest-a-rebuilt-worktree-in-the-checkout
created_at: 2026-12-01T23:45:06Z
updated_at: 2026-12-02T00:02:57Z
---

# fix: refuse to rebuild a worktree inside the repository's own checkout, and show why a resume was refused

## Overview

Resuming a closed session whose working directory is gone rebuilds a git
worktree at the old cwd from the branch the session was launched on
(`rebuild_source` in
`backend/crates/domain/delta-usecase/src/interactor/lifecycle/rebuild_worktree.rs`),
and refuses with `worktree_unrecoverable` (409) when it cannot.

Two problems remain around this path:

1. **A worktree can be nested inside the user's checkout.** When a session was
   launched in a subdirectory of the repository's main checkout (its cwd lies
   under `repo_root`) and only that subdirectory disappears, the rebuild runs
   `git worktree add` at a path inside the checkout itself, creating a linked
   worktree nested in the user's working tree. `rebuild_source` checks that the
   repository and the branch exist, but not where the cwd lies. Add a guard:
   when the session's cwd is `repo_root` itself or lies under it (compare
   normalized paths, component-wise — `/repo-other` is not under `/repo`),
   refuse with `Error::WorktreeUnrecoverable` and a reason that says the
   directory belongs to the repository's own checkout, without touching git.
   A cwd outside `repo_root` (the usual linked worktree location) keeps
   rebuilding as today.

2. **The refusal's reason does not reach the user.** When a send to a closed
   session is refused with `worktree_unrecoverable`, the composer's sending
   chip shows its generic failure copy
   (`frontend/packages/apps/web/src/features/composer/useSubmitSend.ts`, the
   `failSending` call). Only `launch_option_rejected` carries the server's
   message onto the chip today. Carry the server's message for
   `worktree_unrecoverable` too, so the user sees why the session could not be
   resumed (no repository recorded, branch gone, the cwd is inside the
   checkout, …). Keep the comment above that call accurate: it currently says
   `launch_option_rejected` is the one failure whose message is shown.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A use-case test: a session whose cwd is a subdirectory of `repo_root`,
      with the cwd missing, is refused with `WorktreeUnrecoverable` whose
      reason names the checkout, and no `git worktree add` is issued to the
      fake git port.
- [x] A use-case test: a cwd equal to `repo_root` is refused the same way.
- [x] A use-case test: a cwd that only shares a string prefix with `repo_root`
      (e.g. `<repo_root>-wt`) is not refused by the new guard and is rebuilt.
- [x] The existing rebuild tests (cwd outside `repo_root`) still pass.
- [x] A frontend test: a send refused with `worktree_unrecoverable` and a
      message shows that message on the composer's failed chip; other failures
      (other than `launch_option_rejected`) keep the generic copy.
