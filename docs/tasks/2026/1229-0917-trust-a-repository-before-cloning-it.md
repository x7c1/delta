---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1229-0917-trust-a-repository-before-cloning-it
created_at: 2026-12-29T00:17:23Z
updated_at: 2026-12-29T01:10:10Z
---

# feat(server): ask whether to trust a repository before cloning it, and a branch's own agent settings after

## Overview

Delta already asks, before launching Claude Code in a worktree it built,
whether the user trusts what would otherwise be trusted for them: the launch
trust check (`POST /api/launch-trust`, `docs/guides/api/sends.md`;
`backend/crates/domain/delta-usecase/src/interactor/lifecycle/launch_trust.rs`).
It compares the agent configuration (`.claude/`, `.mcp.json`, `CLAUDE.md`) of
the start point with the local clone's `HEAD`, which it takes as what the user
trusted.

A session started from `owner/repo` (`repository` in a new-session send,
which waits while Delta clones into its home) breaks that premise: there is
no clone to read before the send, and a clone the user never touches keeps an
old `HEAD`, so every start from the default branch would ask again after the
default branch's settings changed. For clones in Delta's home
(`<home>/repos/<owner>/<repo>`), and only for those, the rule becomes:

1. **Whether the repository is trusted is asked before cloning.** Trusting a
   repository includes what later reaches its default branch.
2. **Any other branch is asked about only when the branch itself changes the
   agent configuration**, compared from its merge base with the default
   branch, after the clone, with the diff shown. The agent does not start
   until it is answered.
3. **Removing a clone forgets the trust recorded for its path** (already done
   by the clone removal); cloning again asks again.

A clone the user made keeps today's rule.

## Specification

### Before the clone

- `POST /api/launch-trust` accepts the same `repository: { owner, name }`
  a new-session send does (in place of `workdir`), with the start point. When
  Delta's home has no clone yet and the repository is not trusted, it answers
  that the repository needs the user's trust, naming it, without a diff (there
  is nothing local to diff). When it is trusted, it answers that nothing needs
  confirming for the default branch.
- A new-session send with `repository` that the user confirmed carries the
  confirmation (as `confirmed_commit` does today for a workdir); on it Delta
  records the trust for the repository as it records it today for a repository
  root, under the path the clone will take, before cloning. Without a
  confirmation, a repository that needs trust is refused (`409` with the
  existing launch-trust code), creating nothing.
- Where trust is recorded and read is the existing launch-trust store
  (Claude Code's `~/.claude.json` project entries); keep one place.

### After the clone

- Starting from the default branch (`head` start point, or the default
  branch's name) of a trusted repository launches without asking, whatever its
  `HEAD` says.
- Starting from another branch (`remote_branch`, `use_remote_branch`):
  compute the agent-configuration diff between the branch and its merge base
  with the default branch. Empty: launch. Not empty: the session stays waiting
  (not launched) and reports that the branch's own agent settings need
  confirming, with the diff, on its live channel and in its state; the user's
  confirmation (an endpoint of its own, bound to the commit shown, like
  `confirmed_commit`) launches it; a refusal fails the session with a reason
  that says so, keeping its sends.
- The existing check for user-made clones and workdirs is unchanged; tests
  that pin it still pass untouched.

### Docs

- `docs/guides/api/sends.md` (launch trust and the new-session send),
  `docs/guides/api/shapes.md`, `docs/guides/api/live-channels.md` for the new
  state and event.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Launch trust for `repository`: untrusted and not cloned → needs trust,
      no diff; trusted → nothing to confirm for the default branch.
- [x] A repository send without confirmation, for an untrusted repository, is
      refused and creates nothing; with confirmation, trust is recorded before
      the clone starts.
- [x] After the clone: default branch of a trusted repository launches with no
      question even when the clone's `HEAD` differs in agent configuration; a
      branch whose own changes touch the agent configuration waits, reports the
      diff from its merge base, launches on confirmation of that commit, and
      fails on refusal keeping its sends; a branch whose diff from the merge
      base touches no agent configuration launches.
- [x] The rule for user-made clones and workdirs is unchanged (existing tests
      pass unmodified).
- [x] Wire types and bindings regenerated (`make gen-check`).

## Out of scope

- The page (asking in the composer, showing the diff on the session screen).
- Repository list and search.
