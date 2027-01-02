---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check && ! grep -rqE "repositories/clone|CloneRepository" backend/crates frontend/packages/apps frontend/packages/testing frontend/packages/gateway/wire-gen/src frontend/packages/gateway/api-client/src docs/guides'
assignee: null
branch: task/0102-0857-remove-the-unused-clone-root-endpoint
created_at: 2027-01-01T23:57:54Z
updated_at: 2027-01-02T00:32:09Z
---

# refactor(repositories): remove the unused clone-into-a-clone-root endpoint

## Overview

`POST /api/repositories/clone` cloned a repository into a registered clone
root. The UI no longer does that (a session started from the Repository or PR
tab clones into Delta's home instead), and nothing calls the endpoint any
more. Remove it and what only it uses:

- the route and handler (`backend/crates/apps/delta-server/src/api/repositories.rs`)
  and its endpoint table entry (`delta-wire` `endpoint/table.rs`), its request
  type (`clone_repository_request.rs`) and the generated binding,
- the use case that only it drives
  (`delta-usecase` `interactor/repository/clone_repository/`, as far as only
  this endpoint uses it),
- the `/ws` events that only its job emits (`session_event`), and their port
  methods,
- the API guide sections (`docs/guides/api/workdirs.md`,
  `docs/guides/api/README.md`, `docs/guides/api/live-channels.md`), the mock
  handler (`frontend/packages/testing/api-mocks/src/repositoryHandlers.ts`),
  any api-client function, and the tests of the endpoint
  (`delta-server/src/app/tests/clone_roots.rs`).

Keep what the clone into Delta's home reuses: renaming a clone into place from
its hidden (dot-prefixed) build directory, and joining an in-flight clone of
the same repository. Keep registering and scanning clone roots as they are,
and leave the settings screen's wording alone. If something you would remove
is also used by the home-clone path, it stays; say which in the report.

Regenerate the wire bindings (`make gen`).

## Acceptance criteria

### Automated (pipeline-verified)

- [x] No reference to `repositories/clone` or `CloneRepository` remains in the
      backend crates, the frontend packages' sources, or `docs/guides`
      (gate appended to `check_command`).
- [x] The tests of starting a session by cloning into Delta's home (including
      the hidden-directory rename and joining a clone in flight) still pass.
- [x] The tests of registering and scanning clone roots still pass.
