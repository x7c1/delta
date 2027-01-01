# Delta server API

## Overview

The Delta server is a local process that wraps one or more AI agent sessions
and exposes them to a browser UI. Each provider is driven through its own
adapter: Claude Code runs in a tmux pane (driven via `send-keys`, observed
through JSONL transcripts and HTTP hooks), while Codex runs as a
`codex app-server` subprocess spoken to over JSON-RPC. The server handles four
kinds of traffic, and this directory has one page per area:

- The **browser REST surface** (`/api/*`) — the request/response queries and
  commands the browser issues to hydrate state and drive a session — split by
  area:
  - **[sessions.md](sessions.md)** — listing, creating, opening, closing,
    removing (one at a time or old ones in bulk) and interrupting sessions,
    stopping a running Claude turn, plus reading threads and messages.
  - **[sends.md](sends.md)** — enqueueing and managing sends (with the
    launch-trust check a new worktree session runs first), and answering the
    permission requests and questions the agent raises mid-turn.
  - **[workdirs.md](workdirs.md)** — the new-session dialog's sources: working
    directories, git detection, repositories and clone roots, pull requests, and
    opening a known directory in an external editor.
  - **[settings.md](settings.md)** — provider availability and capabilities, the
    launch-option and prompt-template registries, the server version, the
    newer published release it last found and downloading it in the desktop
    app, the storage inventory (where the
    server keeps its files), removing leftover worktrees, Delta's own clones
    of repositories and migration snapshots, and erasing everything Delta
    left on the machine.
  - **[failure-reports.md](failure-reports.md)** — the page's unexpected
    failures, written to the server's log.
- **[live-channels.md](live-channels.md)** — the browser live channels: a
  WebSocket event stream (`/ws`) carrying `SessionEvent`s, a PTY bridge
  (`/pty`) attaching an xterm.js terminal to a session's tmux pane, and a
  comms log (`/comms`) streaming the frames Delta exchanges with a headless
  provider's transport.
- **[hooks.md](hooks.md)** — the control plane (`/hooks/*`): HTTP hooks
  Claude Code fires during a session.
- **[boards.md](boards.md)** — the board API (`/board/*`): how an agent reads
  and changes the boards (`.board.json` diagrams) in its session's working
  directory, with a per-session board token instead of the bearer token, and
  what a person changed on a board since the agent last looked
  (`/board/board/changes`), and the discussions on a board's nodes,
  edges, lanes and groups (`/board/board/discussions`), and deleting a board
  file; the browser's reads, changes and deletes of them
  (`/api/sessions/{id}/boards`, `/api/sessions/{id}/board`,
  `/api/sessions/{id}/board/ops`, `/api/sessions/{id}/board/discussions`) with
  the `board_changed` event that says who made a change, the `board_deleted` and
  the `board_comments_changed` events, and the layout the board pane keeps of
  each board (`/api/boards/{board_id}/layout`).

The JSON shapes shared across those surfaces (`Session`, `Thread`, `Message`,
`ContentBlock`, `Send`) live in **[shapes.md](shapes.md)**.

The server binds to `127.0.0.1` only; it is never exposed on a public
interface. It listens on port `7878` unless `DELTA_PORT` overrides it, so the
base URL every path below hangs off is `http://127.0.0.1:7878`. All request and
response bodies are JSON unless noted otherwise.

These documents are the source of truth for the browser↔server contract. Field
names match the JSON exactly. Every shape on this surface — the `/api/*`
request/response bodies and the `/ws` session events — is defined by the
backend's `delta-wire` crate, which also generates the frontend's
`@delta/wire-gen` TypeScript bindings (`make gen`), so the types cannot drift
from the implementation.

The routes those shapes travel over are declared in the same crate, as
`delta_wire::endpoint::ENDPOINTS`
(`backend/crates/gateway/delta-wire/src/endpoint/table.rs`) — one entry per
method and path, covering the live channels and the hook control plane as well
as `/api/*`. The server mounts every handler through that table and refuses to
build a router that disagrees with it, so the table is the complete and current
list of routes. Every route in it is documented here, and a `delta-wire` test
walks the real table against these files, so a new route cannot be declared
without a section describing it. What the table leaves out — query parameters,
status codes and error bodies — is documented here only.

## The built frontend (`embed-web`)

A `delta-server` built with the `embed-web` cargo feature (`make
server-embedded`) also serves the web app from its own origin, so the page's
REST calls and socket connects are same-origin, exactly as through Vite's proxy
in development. These paths are not endpoints and are not in `ENDPOINTS`: the
static surface is the router's fallback, so it only answers requests no
endpoint matched, and it never answers under `/api`, `/ws`, `/pty`, `/comms`,
`/hooks` or `/health` — an unknown path there keeps its `401`/`404`.

- `GET /` and `GET /index.html` — the page, `Cache-Control: no-cache`, with a
  `Content-Security-Policy` response header (see the
  [security guide](../security.md#the-pages-content-security-policy)).
- `GET /<file>` for any file of the build — typed by extension; the
  content-hashed `assets/*` files are `Cache-Control: public, max-age=31536000,
  immutable`, anything else `no-cache`. MSW's `mockServiceWorker.js` is not
  served.
- Any other `GET` whose `Accept` admits `text/html` — the page (the SPA
  fallback, so deep links and reloads work). Without `text/html` it gets a
  plain `404`, with or without a bearer token, rather than the bearer guard's
  `401`.

The page is not behind the bearer-token guard, since a browser loading it has
no token yet; it is behind the Origin/Host guard. It is served exactly as
built and carries no credential: the page obtains the token through a
one-time code (see [Authentication](#authentication)). The API base needs
nothing: the build leaves `VITE_API_BASE_URL` unset, so the frontend calls
same-origin paths.

## Authentication

Every route except `/health`, `/hooks/*` (which carry the hook secret, see
[hooks.md](hooks.md)), `/board/*` (which carry a board token, see
[boards.md](boards.md#the-board-token)) and `POST /api/auth/exchange` requires
the server's
per-run bearer token: `Authorization: Bearer <token>` on REST calls, a
`token=<token>` query parameter on the live-channel upgrades (a browser cannot
set headers there). A request without the valid token gets `401` with no body.
[security.md](../security.md#handing-the-token-to-the-page) explains the
design.

A **non-browser client** (a script, `curl`) gets the token one of two ways:

- **Fix it in advance** — start the server with `DELTA_AUTH_TOKEN=<token>`;
  the server uses that value for the run instead of minting one. This is what
  the test suites do. The server drops the variable from its own environment
  once read, so the agents it starts do not inherit it.
- **Read the token file** — a running `delta-server` keeps its token in
  `auth-token` in its data directory (owner-only, `0600`), and removes it on a
  clean stop:

  ```sh
  token="$(cat "<data dir>/auth-token")"
  curl -H "Authorization: Bearer $token" http://127.0.0.1:7878/api/version
  ```

  The desktop app does not write this file; its server is reached through its
  window.

A **browser page** never receives the token in a page. It is opened at a URL
with a one-time code in the fragment (`/#code=<code>`) and trades the code for
the token:

### `POST /api/auth/exchange`

Trades a one-time code for the bearer token. Exempt from the bearer guard (the
caller has no token yet), but behind the Origin/Host guard: a foreign `Origin`
is refused with `403`.

Request body:

```json
{ "code": "<one-time code>" }
```

- **200 OK** — the code was minted by this server, unused, and minted less than
  10 minutes ago. It is now spent. Body `{ "token": "<bearer token>" }`.
- **401 Unauthorized** — the code was already used, has expired, or is unknown.
  No body.
- **400 / 415 / 422** — no JSON body, or one without a `code`.

### `POST /api/auth/codes`

Mints a fresh one-time code, for a URL that opens the app
(`<origin>/#code=<code>`). Requires the bearer token; takes no body. This is
what `delta-server open-url` calls.

- **200 OK** — body `{ "code": "<one-time code>" }`.
- **401 Unauthorized** — no valid bearer token.

## HTTP caching

Nothing the API answers is kept in the browser's HTTP cache. That cache
outlives the build that filled it, so after an upgrade it could hand the new
page a response in the old build's shape — even after asking the server, since
an `ETag` names the data and not the shape it is sent in. Both sides keep to
the rule:

- The server answers every endpoint with `Cache-Control: no-store`, whatever
  the status, a guard's refusal included.
- The page requests with `cache: 'no-store'`, so it does not read a response
  the cache already holds, such as one stored by a build that sent no
  `Cache-Control`.

A client may still revalidate a response it holds itself: the page sends the
revision of the board it holds in memory, and an unchanged board is a `304`
([`GET /api/sessions/{id}/board`](boards.md#get-apisessionsidboard)); and
the version of the board listing it holds, and an unchanged listing is a
`304` ([`GET /api/sessions/{id}/boards`](boards.md#get-apisessionsidboards)).

The built frontend's files are not part of the API and
[are cached by their own rules](#the-built-frontend-embed-web).

## Conventions

- All timestamps are ISO-8601 strings.
- `thread_id` is an integer issued by the server. `session_id`, message `uuid`,
  and `prompt_id` are strings.
- Errors carry a JSON body `{ "error": "<message>" }`, except request-decoding
  failures rejected before a handler runs (the framework-level `400`/`415`/`422`
  cases below), which carry a plain-text body from the framework. Some errors
  also include a stable, machine-readable `code` (e.g.
  `{ "error": "...", "code": "resume_unavailable" }`) that clients can branch on
  instead of matching the human message; the field is omitted when there is no
  distinct code. Status codes:
  - `400 Bad Request` — a malformed request. Either rejected before the handler
    (a syntactically invalid JSON body, a missing `Content-Type:
    application/json` header, a missing required query parameter, or a path/query
    segment that cannot be parsed such as a non-integer thread id — plain-text
    body), or rejected by a handler for a structurally valid body whose target is
    ambiguous, contradictory, or names something the server will not act on (see
    [sends.md — `POST /api/sends`](sends.md#post-apisends) — JSON body). A few
    carry a `code` too, e.g. `clone_root_not_registered` from
    [`POST /api/repositories/clone`](workdirs.md#post-apirepositoriesclone), or
    `permission_decision_unsupported` from
    [`POST /api/permissions/{id}/decision`](sends.md#post-apipermissionsiddecision)
    (a decision value this session's provider cannot express — nothing is
    mutated), or `launch_option_rejected` from
    [`POST /api/sends`](sends.md#post-apisends) (two selected rows of one
    launch-option choice group, or a selected launch option the provider's
    adapter will not apply; the message names the offending rows, field or
    config key path) and from
    [`POST /api/launch-options`](settings.md#post-apilaunch-options) /
    [`PATCH /api/launch-options/{id}`](settings.md#patch-apilaunch-optionsid)
    (a dangerous option, or a second row of one choice group, may not be
    default-enabled).
  - `403 Forbidden` — a path the server is not permitted to read, as opposed to
    one that does not exist. Returned by the directory browse
    ([workdirs.md — `GET /api/workdir/list`](workdirs.md#get-apiworkdirlist)).
  - `404 Not Found` — an unknown session id, thread, launch option, or prompt
    template, a board or discussion that is not there (codes
    `board_not_found` and `discussion_not_found`, see
    [boards.md — Errors](boards.md#errors)), or (code
    `github_repository_not_found`) a repository GitHub does not show this account, from
    [`GET /api/github/repositories/lookup`](workdirs.md#get-apigithubrepositorieslookup).
  - `409 Conflict` — the request cannot take effect against current state. The
    body's `code` says which case it is: `resume_unavailable` (the session's
    local transcript file is gone, so `claude --resume <id>` has nothing to
    replay), `worktree_unrecoverable` (resuming a session whose working
    directory is gone, when the session identifies no branch to rebuild it
    from or the directory lies inside the repository's checkout — see
    [`POST /api/sessions/{id}/open`](sessions.md#post-apisessionsidopen)),
    `session_spawning` (a *branch* send whose target session was
    accepted but has not bound yet, so it has ingested no message to branch
    from — a plain send there is accepted as a `queued` row instead; and a
    removal aimed at a session that has not finished starting),
    `session_open` (a removal aimed at a session that is still open — close it
    first), `session_hooks_unreachable` (a send into a session re-adopted after
    a restart whose agent's hooks no longer reach the server — close it and
    send again), `permission_not_pending`, `question_not_pending`,
    `question_blocked_by_permission`, `send_not_cancellable`, `send_not_releasable`,
    `turn_not_stoppable` (a turn stop aimed at a session with no in-flight turn
    of a live pane), `clone_root_duplicate`,
    `clone_dest_exists` (the one path a clone could land on is already taken —
    there is no fallback naming), or `launch_option_builtin` (a delete aimed at
    a launch option Delta ships), or one of the `update_*` codes from
    [`POST /api/latest-release/download`](settings.md#post-apilatest-releasedownload),
    [`/install`](settings.md#post-apilatest-releaseinstall) and
    [`/restart`](settings.md#post-apilatest-releaserestart) (this server may
    not update, or there is nothing to download, install or restart into).
    Nothing is mutated in any of these cases.
  - `415 Unsupported Media Type` — a request body sent with a non-JSON
    `Content-Type`.
  - `422 Unprocessable Entity` — a syntactically valid JSON body that does not
    match the endpoint's schema (a missing required field or a field of the
    wrong type). The board endpoints also answer it, with a JSON body and a
    `code`, for a file that is not a readable board and for a refused operation
    or comment ([boards.md — Errors](boards.md#errors)).
  - `500 Internal Server Error` — a store, transcript, tmux, git, `gh`, agent
    adapter, or workspace failure.

## Health

### `GET /health`

Liveness probe. Returns **200 OK** with the plain-text body `ok`, touching no
state.
