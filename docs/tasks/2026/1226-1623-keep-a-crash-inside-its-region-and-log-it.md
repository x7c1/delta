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
branch: task/1226-1623-keep-a-crash-inside-its-region-and-log-it
created_at: 2026-12-26T07:23:20Z
updated_at: 2026-12-26T08:10:27Z
---

# feat: keep a crash inside its region and record frontend failures in the server log

## Overview

One exception while drawing the board replaced the whole app with "Something
went wrong.", and nothing about it reached the log: it was written to the
webview's console, which nobody can open in the installed app. Contain a crash
in the region it happens in, and record every unexpected frontend failure in
the server's log.

The structure is in place: `src/reporting/` in `frontend/packages/apps/web`
has the one reporter with its sinks, and `RegionFrame`. Extend those. Do not
add `try`/`catch` or reporting calls to individual features.

**Regions.** Put every region of the screen in a `RegionFrame`: the session
list, the conversation (the centre column, whichever pane it shows), the board,
the terminal, the comms log, the settings, the notifications, and the
launch-trust dialog.

- A crashed region says which part could not be displayed and that the rest of
  the app still works, and offers to try again, which renders the region anew.
  A region that can be closed can be closed from that notice, so a board that
  cannot be drawn does not hold its column. Use one component for these
  notices. The app-wide one stays as the last resort.
- Reset a region when what it shows changes (the focused session), as the
  terminal does.
- What is remembered must not bring the crash back for good. The chosen board,
  the chosen settings category and the chosen tab of the new-session screen
  survive a reload, so one that cannot be drawn would keep its whole region
  down. Give the drawn board and the content of a settings category and of a
  new-session tab a frame of their own, inside the region's, that is reset by
  the choice: the board tabs, the category list and the tab strip stay, and
  another one can be chosen. Report them under names of their own.
- The way to the other regions stays. When the conversation is down, the
  buttons that open the terminal, the comms log and the board are still there;
  when the session list is down, a new session and the settings can still be
  reached.
- When trying again crashes at once, the notice says that it failed again;
  otherwise the button seems to do nothing.
- The board's code is loaded lazily, and `React.lazy` keeps a failed load for
  good; trying again must load it again.
- An overlay that crashes must not leave something waiting: a crashed
  launch-trust dialog answers its question as cancelled, or the send that asked
  would never happen and never fail. There is nothing left to try again then,
  so its notice only closes. A crashed notification area shows nothing in its
  place.
- `region.app` goes outside the providers in `App.tsx`, so a crash in one of
  them is caught too.

**The other entry points.** Connect each to the reporter once, where the app
starts:

- React's root: `onUncaughtError`, and `onCaughtError` so that a crash a
  boundary already reported is not written a second time by React.
- `window`'s `error` and `unhandledrejection`. Ignore the "ResizeObserver loop"
  notices, which browsers send there and which are not failures.
- Startup (`bootstrap` in `main.tsx`), which today is `void`ed: report a
  failure and show it on the page with a way to reload, rather than leaving
  the page blank. It must work when React never rendered.
- The query and mutation caches of `createQueryClient`. An `ApiError` is the
  server's own answer, which the server logs when it is at fault and features
  handle when it is not, so it is not reported here. Anything else a query or a
  mutation fails with is.

A failure must be reported once, not by two of these.

**The log.** A second sink sends reports to a new endpoint, declared in
`delta-wire` like the others (`make gen` for the bindings), behind the bearer
token, through the API client:

- The server writes one log line per report, at `error` or `warn` by its
  level, under a target of its own that a filter can name (as
  `delta_server::http` is for requests). The operation, the message, the
  stack, the component stack, the other details and the page's build go in
  fields. Line breaks and control characters are escaped, so that a report is
  one line and cannot pass for another. The Rust location of such a line is
  always the handler, so the stack and the operation are what locate it.
- The page's build is the version string the page was built as, not the
  server's: a page left open or cached across an upgrade differs from its
  server, and that difference is worth seeing. If the page cannot know it
  today, give it a build identifier at build time the way the server gets its
  own.
- The log holds decisions and shapes, not content (`docs/guides/security.md`,
  "Log hygiene"). Send no conversation text. For a value that was thrown but is
  not an `Error`, send its type and not the value; a `cause` goes as its name,
  message and stack. A `SyntaxError` from parsing JSON quotes the text it
  failed on in its message, so its message must not go verbatim.
- Bound it: a length for each field, enforced by the server as well; the same
  failure repeated is sent once with a count rather than each time; and a
  number of reports per minute, beyond which the page says how many it dropped.
- Sending must not cause reports: a failed send is dropped, and is neither
  retried nor reported. Before the page has a token, reports are held, up to a
  limit, and sent when it gets one. In mock mode nothing is sent.

**Panics.** A panic in the server is written to stderr only, outside the log
file. Send panics to the log too, with their location, from one hook installed
where each binary sets up logging, keeping what the default hook prints. The
desktop app already catches a panic at startup; keep that working.

Document it: the endpoint in `docs/guides/api/`, the log lines and how to find
them in `docs/guides/development/logging.md`, what may be in them in
`docs/guides/security.md`, and the entry points where the reporter is described
in `docs/guides/development/README.md`.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] For each region, a test makes it throw and asserts that its notice is
      shown, that the rest of the workspace is still there, and that the crash
      is reported once under the region's name.
- [x] Tests assert that trying again renders the region, that it loads the
      board's code again after a failed load, and that a crashed launch-trust
      dialog cancels the send that waits for it.
- [x] Tests assert that with one board that cannot be drawn chosen, another can
      be chosen and is drawn, and the same for a settings category and a
      new-session tab; that the buttons for the other panes are there while the
      conversation is down, and a new session and the settings while the session
      list is; and that a second crash in a row is told as such.
- [x] Tests assert that a failure thrown outside React, an unhandled rejection
      and a failing startup are each reported once, that a failing startup
      shows a page with a way to reload, that a query failing with an
      `ApiError` is not reported and one failing with another error is.
- [x] Tests of the sending sink assert the limits, the count of repeats, the
      held reports, that a failed send is not reported, and that neither the
      text a JSON parse failed on nor a thrown value is sent.
- [x] Router tests assert that a report is logged as one line at its level with
      its fields, that a line break in a field does not start a new line, that
      an overlong field is cut, and that the endpoint refuses a request without
      the token.
- [x] A test asserts that a panic reaches the log with its location.
- [x] A browser end-to-end test has a server answer a board the page cannot
      draw, and asserts that the conversation stays usable.

### Before merge (verified outside the check command)

- [x] In the desktop app on Linux, a page that crashes in one region keeps the
      others usable, and the crash is in the app's log file with its operation,
      message, stack and the page's build.

## Out of scope

- Turning a position in the built JavaScript back into a source line.
- Sending anything off the machine.
