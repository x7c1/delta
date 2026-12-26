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
branch: task/1226-1605-report-frontend-errors-through-one-place
created_at: 2026-12-26T07:05:34Z
updated_at: 2026-12-26T07:23:03Z
---

# refactor(web): report frontend errors through one place and frame regions in one component

## Overview

The web app has no single place where a failure is reported. Each feature
calls `console.error` or `console.warn` itself, with its own wording, and the
app's regions are fenced by hand: the terminal pane has an `ErrorBoundary`, the
board pane only a `Suspense`, the comms log nothing. Reporting failures
somewhere other than the console, or fencing every region, would today mean
editing each of those places. Prepare for both without changing what a user
sees.

**One reporter** (in `frontend/packages/apps/web/src/`, a module of its own):

- One function for an error and one for a warning. Both take a fixed operation
  name first, required by the type: a dotted, lowercase, literal name such as
  `board.layout` or `auth.exchange`, usable for searching like a log target. It
  does not change when code moves or a build is minified, which a file name or
  a line number does.
- The error is taken as it was caught (`unknown`), and is passed on as the
  `Error` itself, never as its message, so its `stack` and `cause` survive.
  A thrown value that is not an `Error` is wrapped in one that keeps it as
  `cause`.
- A call with nothing caught (the warnings that only describe a state) has no
  stack, so the reporter makes an `Error` at the call and removes its own frame
  from the stack where the engine supports it (`Error.captureStackTrace`). This
  matters because a `console.error` inside a shared function is attributed by
  the browser's tools to that function, not to its caller: the stack is what
  keeps the location.
- Optional details are a flat record of short facts, such as a board's path or
  a count.
- It hands a structured report to a sink. The only sink in this change writes
  to the console, with the same levels as today. The next change adds another
  sink, so the reporter must accept one without its callers changing, but do
  not build anything for that beyond the sink itself.

Move every direct `console.error` and `console.warn` in `apps/web/src` to it:
`CommsLogPane.tsx`, `PermissionNotice.tsx`, `useBoardWriter.ts` (four),
`useBoardLayout.ts` (two), `keptLayouts.ts`, `establishAuth.ts` (two). Make
ESLint refuse `console` in `apps/web/src` outside the console sink (tests
excepted), so the structure holds. `api-client` cannot depend on the web app
and keeps its one `console.debug`, which records an expected condition; its
other failures already reach the app as thrown errors or callbacks.

`ErrorBoundary` in `ui-kit` cannot depend on the app either. Replace its
`console.error` and its `label` with a required `onError(error, info)`
callback, so that a boundary whose crash goes unreported cannot be written.

**One frame for a region** (in the web app): a component that holds an
`ErrorBoundary` whose `onError` reports to the reporter under the region's
name with React's component stack, and a `Suspense`. It takes the region's
name, its loading fallback, its crash fallback and the reset key. Put the two
existing boundaries (the whole app in `App.tsx`, the terminal in
`WorkspaceScreen.tsx`) on it, with the fallbacks they show today. The board
pane keeps its bare `Suspense` in this change: fencing it changes what a user
sees on a crash, and belongs to the change that fences every region.

**The `catch` clauses.** Go through every `catch` and `.catch` in
`apps/web/src`. Most recover on the spot from something expected, such as
`localStorage` being unavailable or text that is not JSON, and stay as they
are; adding a report to each of those is what this change must not do. Only
one that hides an unexpected failure with neither the user nor the console
told is a defect: `confirmLaunchTrust.ts` starts the launch when the trust
check itself fails, and says nothing. Keep that behaviour and report the
failure as a warning. Fix others of that kind the same way if there are any.

Describe the reporter, the operation names and the region frame where the
frontend's structure is documented (`docs/guides/development/`), briefly.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] ESLint fails on a `console` call in `apps/web/src` outside the console
      sink, and `apps/web/src` has none.
- [x] Tests assert that a reported `Error` reaches the sink as the same object,
      that a value that is not an `Error` is wrapped with the value as its
      `cause`, and that a warning with no error carries a stack whose first
      frame is the caller's.
- [x] Tests assert that a region that throws reports its name and the
      component stack once and shows its fallback, that a changed reset key
      renders the region again, and that a suspended region shows its loading
      fallback.
- [x] Tests assert that a failed launch-trust check still starts the launch and
      is reported.
- [x] The existing tests of the terminal's and the app's fallbacks pass.

## Out of scope

- Sending reports to the server, and reports from places that have none today
  (React's root, `window`, startup, queries and mutations).
- Fencing regions that have no boundary today.
