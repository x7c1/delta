# Failure reports (`/api/failure-reports`)

How the page tells the server's log about its unexpected failures. What the
lines look like and how to find them is in
[logging](../development/logging.md#failures-in-the-page); what they may hold is
in [security](../security.md#log-hygiene).

## `POST /api/failure-reports`

Write one line to the server's log about a failure in the page. Requires the
bearer token like the rest of `/api/*`.

- **Request**:

  ```json
  {
    "level": "error",
    "operation": "region.board-drawing",
    "message": "TypeError: Cannot read properties of null (reading 'map')",
    "stack": "at graph (http://127.0.0.1:7878/assets/BoardPane-xeWIuuJr.js:1:2345)",
    "component_stack": "at BoardPane (http://127.0.0.1:7878/assets/BoardPane-xeWIuuJr.js:3:456)",
    "cause": null,
    "details": { "path": "docs/a.board.json" },
    "page_build": "v0.8.0",
    "count": 1
  }
  ```

  - `level` — `error` or `warning`; the line is logged at `error` or `warn`.
  - `operation` — the fixed name of what was being done.
  - `message` — the error's name and message.
  - `stack`, `component_stack` — the JavaScript stack's frames, and React's
    component stack; `null` when there is none.
  - `cause` — the name, message and stack of the error's `cause`, or `null`.
  - `details` — short facts, each a string, a number, a boolean or `null`.
  - `page_build` — the version string the page was built as, in the form
    [`GET /api/version`](settings.md#get-apiversion) answers. A page left open
    across an upgrade is another build than its server.
  - `count` — how many times the failure happened since the page last reported
    it.

- **204 No Content** — the line is written.
- **401** — no token, or a wrong one. Nothing is logged about the report.
- **422** — a field is missing or of another type.

A text over its limit is cut and ends in `… (cut)`; the request is not refused.
The limits, in characters, are 100 for `operation` and `page_build`, 1,000 for
`message` and for all of `details`, 4,000 for `component_stack` and `cause`, and
8,000 for `stack`.
