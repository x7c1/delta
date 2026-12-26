# Logging

## Overview

Where Delta's log goes, how to change its level, and how to see which HTTP
requests the server receives.

- The `delta-server` binary logs to stdout only, filtered by `RUST_LOG`
  (default `info`). `make dev` and the e2e harnesses redirect it to files
  (`make dev`'s is `.tmp/delta-server.log`; see [local-run.md](local-run.md#launch)).
- The desktop app logs to stdout **and** to a daily file in the platform's app
  log directory. Its level comes from `RUST_LOG` when set, otherwise from a
  `log-filter` file in its data directory, otherwise `info`.
- Every HTTP request is logged at `debug` under the `delta_server::http`
  target. `info,delta_server::http=debug` turns that log on and nothing else.
- An [unexpected failure in the page](#failures-in-the-page) is logged under
  `delta_server::frontend`, and a [panic](#panics) under `delta_server::panic`.
- `make resolve-stack` turns the minified positions in a page's failure
  [back into source lines](#reading-a-stack-as-source-lines).
- Dependencies that log through the `log` crate rather than `tracing` (such as
  `rustls-platform-verifier`, warning about a system certificate it cannot
  read) go through the same filter to the same outputs, under their module
  path as the target.
- `trace` records terminal input and output and live-channel payloads, so a
  trace log must not be shared as it is ([trace](#trace)).

## The desktop app's log file

The file is `delta-desktop.<YYYY-MM-DD>.log` in the directory Tauri's path
resolver names as the app log directory:

| OS | Directory |
| --- | --- |
| macOS | `~/Library/Logs/<identifier>` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/<identifier>/logs` |

`<identifier>` is `io.github.x7c1.delta` for the installed app and
`io.github.x7c1.delta.dev` for the dev build (`make desktop-dev`). A new file is
started each day and only the last seven are kept. Every line also goes to
stdout, so the Linux desktop session's journal and the terminal running
`make desktop-dev` still show it.

The directory is readable by you only (mode `0700`) and so is each file
(`0600`): the lines name paths and sessions, and a `debug` or `trace` filter
records far more. The file is written by a background worker, so a request
never waits on the disk; what the worker still holds is written out when the
app quits. When the directory cannot be created or the file cannot be
opened, the app logs a warning to stdout and carries on with stdout only.
Erasing everything from Settings → Storage removes the directory with the
app's other files.

## Changing the level

`RUST_LOG` wins whenever it is set, for both the desktop app and the
`delta-server` binary.

An app started from the launcher, the Dock or Finder has no `RUST_LOG`, so the
desktop app also reads [`EnvFilter`] directives from `log-filter` in its data
directory (`DELTA_DATA_DIR` when set, else
`<platform data dir>/<identifier>` — `~/Library/Application Support/<identifier>`
on macOS, `${XDG_DATA_HOME:-~/.local/share}/<identifier>` on Linux):

- Directives may be on one line, comma-separated, or on several lines, which
  are joined with `,`. A line starting with `#` is ignored.
- A missing or empty file means `info`.
- A file that does not parse logs a warning naming the file, and the app logs
  at `info`.
- The file is read once, at launch: a change takes effect on the next launch.

The `delta-server` binary does not read `log-filter`. It is always started from
a shell or a script (`make dev`, the e2e harnesses), where `RUST_LOG` can be
set directly.

At launch the desktop app logs the filter in use and where it came
from (`filter_source`: `RUST_LOG`, the file's path, or `default`) and the log
directory, in a `delta-desktop logging` line.

[`EnvFilter`]: https://docs.rs/tracing-subscriber/latest/tracing_subscriber/filter/struct.EnvFilter.html

## Trace

`trace` records what the server handles, not only what it decides: what is
typed into a terminal and what it prints, and the payload of every frame on the
live channels — the WebSocket library Delta's sockets use logs frame contents at
`trace`. A trace log therefore holds prompts, the agents' replies and whatever a
terminal showed, and must not be shared as it is.

When the filter in use enables `trace` for every target (a directive with no
target, such as `trace` or `info,trace`), both the desktop app and the
`delta-server` binary log one `warn` line saying so at startup. A filter that
traces one target (`delta_server=trace`) is not warned about, but what that
target records at `trace` still needs the same care.

At the default level, the log carries no prompt text: the lines that report a
prompt Claude Code rewrote log each text's length and a short hash, and the
texts only at `debug` ([security](../security.md#log-hygiene)).

## The request log

Each request the server answers — the API, the hooks, the WebSocket upgrades
and the static web frontend — is logged once its response is ready, including a
request the bearer-token guard (`401`) or the origin guard (`403`) refuses:

```text
2026-10-10T10:20:31.512843Z DEBUG delta_server::http: request method=GET route="/api/sessions/{id}/threads" path="/api/sessions/0199d0a4-5b7e-7c31-9a3f-2f6e1c0d8b44/threads" status=200 elapsed_ms=3.4
```

- `route` is the route template the request matched, so lines can be grouped by
  route; `-` when no declared route matched (a static asset, or a `404`).
- `elapsed_ms` is the time to the response. For a WebSocket upgrade it is the
  upgrade alone; the socket's life is not logged.
- Only the path is logged, never the query string or a header: the WebSocket
  upgrades carry the bearer token in their query, the hooks their secret, and
  other routes carry filesystem paths.

To turn it on in the desktop app, write the directive into `log-filter` and
relaunch. For the installed app on Linux:

```bash
echo 'info,delta_server::http=debug' > ~/.local/share/io.github.x7c1.delta/log-filter
```

On macOS the file is
`~/Library/Application Support/io.github.x7c1.delta/log-filter`. Remove the
file (and relaunch) to turn it off again. For the `delta-server` binary, set
`RUST_LOG` instead; `make dev` passes it on to the server:

```bash
RUST_LOG=info,delta_server::http=debug make dev
```

## Failures in the page

The page's console cannot be opened in the installed app, so the page also sends
its unexpected failures to the server
([`POST /api/failure-reports`](../api/failure-reports.md)), which writes one line
for each, at `error` or `warn`. The default filter shows them:

```text
2026-12-26T10:20:31.512843Z ERROR delta_server::frontend: frontend failure operation="region.board-drawing" error="TypeError: Cannot read properties of null (reading 'map')" count=1 page_build="v0.8.0" server_build="v0.8.0" details="{\"path\":\"docs/a.board.json\"}" stack="at graph (http://127.0.0.1:7878/assets/BoardPane-xeWIuuJr.js:1:2345)\nat …" component_stack="at BoardPane …"
```

- `operation` and `stack` say where the failure was. `operation` is one of the
  names in `src/reporting/failureReport.ts` of the web app; the ones that start
  with `region.` are crashes of a part of the screen.
- `page_build` differs from `server_build` when the page was left open, or
  cached, across an upgrade. The positions in `stack` are those of the page's
  build, in its minified files;
  [`make resolve-stack`](#reading-a-stack-as-source-lines) reads them.
- Line breaks and control characters are escaped, so a report is always one line.
- `count` is how many times the failure happened since the last line about it.
  The first time is logged at once; repeats within a minute are counted and
  logged as one line when it is over.
- A page sends at most 30 reports a minute. `operation="reporting.dropped"` says
  how many it left out. Reports made before the page holds a token are sent when
  it gets one; one that cannot be sent is dropped.

To see only these lines of the installed app on Linux:

```bash
grep -h delta_server::frontend ~/.local/share/io.github.x7c1.delta/logs/*.log
```

### Reading a stack as source lines

`make resolve-stack` reads log lines, or a stack on its own (WebKit's,
Chromium's or React's component stack), from standard input:

```bash
grep -h delta_server::frontend ~/.local/share/io.github.x7c1.delta/logs/*.log | tail -n 1 | make resolve-stack
```

It prints the line with its stacks below it, each position replaced by the file,
line and column of the source, followed in brackets by the name the source has
at that position, when the map records one:

```text
2026-12-26T08:16:21.603904Z ERROR delta_server::frontend: frontend failure operation="query.fetch" error="TypeError: …" count=1 page_build="v0.8.0+dev.4d61635e" …
stack:
    at Tr (frontend/packages/gateway/api-client/src/cache.ts:270:52)
    at queryFn (frontend/packages/gateway/api-client/src/session-queries.ts:60:7 [seedSessionThreads])
```

The name in front of a position is still the minified one. The lines are those
of the commit the page was built from, not of your checkout. A frame that cannot
be resolved is left as it is.

The positions are looked up in source maps, which no build of the app contains.
`make web-dist`, and so every target that builds the desktop app or the embedded
server, moves the maps it makes to `delta-source-maps` in the user's cache
directory (`${XDG_CACHE_HOME:-~/.cache}` on Linux, `~/Library/Caches` on macOS),
or to the absolute path in `DELTA_SOURCE_MAPS_DIR`. All checkouts share it, and
each build drops the maps that no build has made for 90 days. A built file's name
has a hash of its content, which is what ties it to its map.

An app built on this machine therefore resolves right away. For any other, such
as a release, the command names the files whose map is missing and prints how to
make them: building the same commit with the same
[build origin](README.md#build-origin) gives files of the same names. Do that in
a separate worktree to keep your checkout as it is. A release build ends in an
error without `cargo-about`, but has moved its maps by then. A build of
uncommitted changes cannot be made again once its map is gone.

`make web-dist` of a commit that has no `make resolve-stack` yet, v0.8.0
included, makes no maps. There, build them and copy them by hand to the
directory named above (Linux's default in this example), with
`DELTA_BUILD_ORIGIN=local` for a local build:

```bash
cd frontend
pnpm install --frozen-lockfile
export DELTA_BUILD_ORIGIN=release
pnpm --filter "@delta/web..." build
pnpm --filter @delta/web exec vite build --sourcemap hidden
mkdir -p ~/.cache/delta-source-maps
cp packages/apps/web/dist/assets/*.js.map ~/.cache/delta-source-maps/
```

Maps made this way lead to the compiled `dist/*.js` of the workspace packages
under `frontend/packages/`, not to their TypeScript; only `@delta/web` itself
resolves to its sources.

## Panics

A panic in either binary is printed to stderr as usual, and logged at `error`
with its place in the source:

```text
2026-12-26T10:20:31.512843Z ERROR delta_server::panic: panicked location="crates/apps/delta-server/src/pty.rs:120:9" thread="tokio-rt-worker" panic="…"
```
