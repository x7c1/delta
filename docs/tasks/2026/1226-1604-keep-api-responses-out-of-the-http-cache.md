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
branch: task/1226-1604-keep-api-responses-out-of-the-http-cache
created_at: 2026-12-26T07:04:00Z
updated_at: 2026-12-26T07:18:39Z
---

# fix(api): keep API responses out of the browser's HTTP cache

## Overview

After an upgrade, the desktop app can open on "Something went wrong." and stay
there: reloading and restarting do not help. The page crashed with
`TypeError: undefined is not an object (evaluating 'd.lanes.map')`, in
`useBoardLayout.ts`, while the server was answering correctly.

The page was given a board response an older build had sent. The API sends no
`Cache-Control`, so the webview stores responses in its HTTP cache, which
outlives the build. On the first read after a launch the page holds no board
and sends no `If-None-Match`, so the webview revalidates its own stored copy.
The `ETag` of `GET /api/sessions/{id}/board` is the hash of the board file's
bytes: it names the data, not the shape the data is sent in. The file had not
changed, so the server said `304`, and the webview handed the new page the old
response, which has no `lanes`. Nothing in this is particular to WebKit; any
browser may do the same.

The page needs nothing from that cache. It revalidates the board it holds in
memory itself (`useSessionBoardQuery` sends the held revision, and handles the
`304`), and that copy never outlives the build. So keep the API out of the HTTP
cache altogether, at the one place each side has for it, rather than changing
what one endpoint's `ETag` covers:

- **Frontend**: `ApiTransport`
  (`frontend/packages/gateway/api-client/src/http-transport.ts`) is the only
  holder of `fetch`, but calls it in two places (`send` and
  `exchangeAuthCode`). Give it a single private method that calls `fetch`, and
  request with `cache: 'no-store'` there. This is what also helps an
  installation whose cache already holds old responses: with `no-store` the
  browser does not read them. A header from the server alone would not.
- **Server**: answer every declared endpoint with `Cache-Control: no-store`,
  from one layer around the endpoint router (`RouteBinder::finish` in
  `backend/crates/apps/delta-server/src/route_binder.rs`), outside the guards
  so that a refusal carries it too. The two handlers in `api/auth.rs` that set
  the header themselves then no longer need to.
- The board endpoint keeps its `ETag` and its `304` to a matching
  `If-None-Match`: the page's own revalidation depends on them.
- The built frontend's files (`app/static_web`) keep their caching: `immutable`
  for the content-hashed `assets/`, `no-cache` for the rest. Their names change
  with their content, so they do not have this problem.
- Document the rule once in `docs/guides/api/README.md`, and make the places
  that mention `no-store` or the board's `304` agree with it
  (`docs/guides/api/boards.md`, `docs/guides/security.md`).

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A client test asserts that a request, a request that revalidates a held
      board with `If-None-Match`, and the one-time code exchange are all sent
      with `cache: 'no-store'`.
- [x] Router tests assert `Cache-Control: no-store` on a successful answer, on
      an error a handler returns, on a `304`, and on a guard's `401`.
- [x] The existing static frontend tests still assert `immutable` for a hashed
      asset and `no-cache` for the page.
- [x] The board endpoint still answers `304` to a matching `If-None-Match`.

### Before merge (verified outside the check command)

- [x] In WebKitGTK, with an HTTP cache holding a board response without
      `lanes` that an older build stored, the new build opens the session with
      its board pane open and draws the board. The build before this change
      shows "Something went wrong." with the same cache.

## Out of scope

- Containing a crash in one part of the page, and getting it into the log.
  Both follow in changes of their own.
