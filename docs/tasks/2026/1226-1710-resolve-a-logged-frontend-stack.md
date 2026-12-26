---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make -j4 -O check'
assignee: null
branch: task/1226-1710-resolve-a-logged-frontend-stack
created_at: 2026-12-26T08:10:45Z
updated_at: 2026-12-26T08:30:48Z
---


# feat: turn a logged frontend stack back into source lines

## Overview

The server's log records the stack of a frontend failure, but the stack of an
installed app names positions in minified files
(`/assets/index-CKbr6kdB.js:9:81234`). Make it possible to read them as source
lines, without shipping source maps in the app.

The name of a built JavaScript file carries a hash of its content, so it
identifies its source map without any other build identifier. Building the same
commit again gives files of the same names (checked for v0.8.0: the names in
the released bundle and in a rebuild of its tag are the same), and turning on
hidden source maps does not change the names. So the maps of a released build
need not be kept or published: rebuilding its commit makes them again. A local
build may come from a working tree that no longer exists, so its maps are kept.

- The web build emits hidden source maps (`build.sourcemap: 'hidden'`, so that
  the files carry no reference to a map), for the worker's file too.
- `make web-dist` moves the maps out of `dist/`, so that neither the embedded
  server, the desktop app nor a release bundle contains one, into a
  directory that later builds add to, under the user's cache directory rather
  than the checkout, since a checkout may be a worktree that is deleted; an
  environment variable overrides it. Drop maps older than 90
  days, so it does not grow for ever. The build fails if a map is left in
  `dist/`. The plain `pnpm build`, which `make check` embeds as well, must not
  embed maps either.
- A command (`make resolve-stack`, reading standard input) takes a stack, or a
  whole log line as the server writes it with its escaped line breaks, and
  prints it with each position it can resolve as the source file, line, column
  and name. It leaves the frames it cannot resolve as they are, and says which
  file's map is missing and how to make it: check out the commit the line's
  build names and run `make web-dist` there, with the build origin the line
  implies.
- Both forms of stack are read: WebKit's (`name@url:line:column`) and
  Chromium's (`at name (url:line:column)`), and React's component stack.
- Prefer a source map library that is already in the dependency tree; adding
  one as a development dependency is fine.

Document it in `docs/guides/development/logging.md`, next to the description
of the lines it reads.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] Tests assert that a WebKit stack, a Chromium stack, a component stack and
      an escaped log line are resolved against a map, that an unresolvable
      frame is kept as it is, and that a missing map is named with the way to
      make it.
- [x] Tests assert that the maps are moved out of the build output and that old
      ones are dropped.
- [x] A test asserts that the embedded build holds no `.map` file and no
      `sourceMappingURL`.

### Before merge (verified outside the check command)

- [x] A failure logged by a desktop build made with `make web-dist` is resolved
      to the line of the source that threw it.

## Out of scope

- Publishing source maps with a release.
