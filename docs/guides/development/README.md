# Development

## Overview

How to build, test, lint, and run Delta locally. Delta has two parts: a Rust
backend (`backend/`) and a TypeScript frontend (`frontend/`).

The unified entry point is `make`, run from the repo root: it wraps the
per-part commands and the `scripts/dev.sh` loop so you do not have to `cd` into
each part or remember the underlying `cargo`/`pnpm` invocations. Run `make help`
for the full target list. These guides name the relevant `make` target for each
task and keep the underlying commands only where there is no target (one-time
setup and env-overridden runs).

This file covers the platform baseline and the day-to-day commands for each
part. The larger workflows live in their own files:

- **[e2e.md](e2e.md)** — the headless Playwright suites: mock mode (`make e2e`)
  and fake mode against the real backend (`make e2e-fake`).
- **[canary.md](canary.md)** — the real-agent canary suites (`make e2e-real-claude`,
  `make e2e-real-codex`), the drift runbook, and the automatic canary trigger.
- **[local-run.md](local-run.md)** — running the whole thing locally with
  `make dev`.
- **[logging.md](logging.md)** — where the server's and the desktop app's log
  goes, changing its level, the per-request log, and the lines about failures in
  the page and panics.
- **[release.md](../release.md)** — the release flow and its supporting
  automation.
- **[install/](../install/README.md)** — installing the released desktop app as an
  end user (not needed for development).

## Supported platforms

Delta is officially supported on **Linux** and **macOS** for both development
and runtime. The dev scripts (`scripts/dev.sh`, `scripts/stop.sh`,
`scripts/reset.sh`) and the `Makefile` target the common shell baseline shared
by both — see "Portability conventions" below.

### Prerequisites by platform

| Platform | Prerequisites |
|----------|---------------|
| Linux | `tmux`, `lsof`, `jq`, GNU `make`, `bash`, and the Playwright Chromium the e2e suites launch. On Debian/Ubuntu, `scripts/setup-system.sh` installs all of these together with the desktop shell's libraries below (it installs the Chromium at the version `frontend/pnpm-lock.yaml` pins, so rerun it after a Playwright bump); elsewhere install the tools with the system package manager and the browser as [e2e.md](e2e.md#mock-mode-make-e2e) describes. |
| macOS | `tmux` and `jq` via Homebrew (`brew install tmux jq`). `lsof`, `make` (GNU make 3.81), `awk`, `bash` 3.2, `date`, and `pkill` ship with the system. Installing the Xcode Command Line Tools (`xcode-select --install`) is the standard way to get `make`. |
| Linux, desktop shell only | The system libraries Tauri v2 links against, needed only to build `delta-desktop` (`make desktop-dev`, `make desktop`, and `make check`'s `check-desktop-build` and `check-backend-doc`); `scripts/setup-system.sh` installs them on Debian/Ubuntu. macOS needs nothing beyond the Xcode Command Line Tools. |

In addition, both platforms need rustup (which provides `cargo`; see
[Rust toolchain](#rust-toolchain)) and pnpm (via `corepack enable`), plus the
agent CLIs you plan to drive: an authenticated Claude Code (`claude`) and/or
Codex (`codex`) — see [local-run.md](local-run.md).

### Rust toolchain

The Rust version is pinned in `rust-toolchain.toml` at the repository root,
together with the components the checks use (`rustfmt`, `clippy`). Every
`cargo` call in the repository, in `backend/` or elsewhere, resolves that
version, and rustup downloads it on first use, so there is nothing to install
by hand beyond rustup itself. CI installs the same version from the same file
(`rustup toolchain install`, which reads it when given no toolchain name), so
the file is the only place the version is written.

A new Rust release therefore never reaches `main` on its own: Dependabot's
weekly `rust-toolchain` update raises the pinned version in a pull request,
whose checks show what the new compiler and lints break. Fix those findings in
that pull request before merging it.

### `lsof` is assumed

`scripts/dev.sh`'s `port_in_use` / `kill_port` helpers prefer `lsof` for port
probing and teardown. They fall back to `ss` or `fuser` (Linux-only) when
`lsof` is missing, gated by `command -v`, but a host without `lsof` is not a
supported configuration. macOS ships `lsof` by default, so this is only a
concern on stripped-down Linux images.

### Portability conventions

The dev scripts are written against a shell baseline that runs unmodified on
both platforms. Keep changes within this baseline so macOS support does not
regress:

- Stick to **bash 3.2 / POSIX-compatible** idioms — macOS still ships bash 3.2
  by default, and the scripts are run under that version.
- Avoid bash-4-only features: associative arrays (`declare -A`),
  `mapfile` / `readarray`, case-modifying expansions (`${var,,}` / `${var^^}`),
  and `&>>` redirection.
- Avoid GNU-only flags and tools: `readlink -f`, GNU-style `sed -i`,
  `date -d`, `grep -P`, GNU `stat`, `nproc`, and reads from `/proc`.
- When a feature genuinely needs a Linux-only tool (e.g. `ss`, `fuser`), gate
  it with `command -v` and provide an `lsof`-based path or a no-op fallback so
  the script still does the right thing on macOS.

## Backend (`backend/`)

Quality gate — `make build`, `make test`, and `make lint` each cover both
parts and stay fast, for the inner loop. `make check` is the pre-PR gate: it
runs the whole thing for both parts at once (build, test, lint, the frontend
typecheck, the backend's rustdoc, the backend and frontend source-file
lengths, the generated-bindings freshness check, the vendored Codex schema's
stored form, the canary gate's, the re-vendor script's, the freshness
check's, the system setup script's and the desktop pre-flight check's own
stubbed tests, the workflow pin check and its test) **plus both Playwright suites**, so passing it means CI
will pass — except CI's `audit` job: the dependency audit, which needs the
network (see [Workflows and dependency audit](#workflows-and-dependency-audit)),
and the licence check, which needs `cargo-about` (see
[Third-party licences](#third-party-licences)).
`make check` needs tmux, because `make e2e-fake` drives the real backend
through one, and `jq`, which is what the vendored schema's stored form is
defined in terms of.

`make check` is a dependency graph, not a script: each step is a target that
depends only on what it needs (the backend tests, clippy and the freshness
check on the backend build; the frontend typecheck, tests, lint and mock e2e
on the frontend build; the fake-mode e2e and the rustdoc check on both builds;
the file-length checks and the script checks on nothing). Run it with `-j` to
let independent steps overlap — the wall clock then approaches CI's longest job
instead of the sum of all steps:

```bash
make -j4 check      # parallel; add -O to keep each step's output together
make check          # serial, in the same dependency order
```

The rustdoc check, `check-backend-doc`, runs
`cargo doc --workspace --no-deps --document-private-items` with
`RUSTDOCFLAGS="-D warnings"`. The crates are an application's internals, so
their private items are documented too, and a link in a private item's doc
that no longer resolves is wrong documentation. One run covers the plain
`cargo doc` as well: rustdoc still reports a public item's doc that links to a
private item (`rustdoc::private_intra_doc_links`) under
`--document-private-items`, only with a different note — make the target
reachable or stop linking to it.

It needs the frontend build because `--workspace` takes in the desktop shell,
which embeds the web app's `dist/`.

The file-length check, `check-backend-file-length`, fails when a `*.rs` file
under `backend/crates/` is longer than 1000 lines, and names each one. A file
that long mixes responsibilities, so split it into a directory module whose
submodules each own one: one type per module, and tests next to what they test
or in a `tests/` directory split by behaviour. Pick the seams from what the
code does, not from line counts — a submodule that ends near the limit is a
sign the seam is wrong. A generated file that crosses the limit is exempted by
its path in `BACKEND_FILE_LENGTH_EXCLUDE` in the `Makefile`. The check needs no
build, and CI's backend job runs it too.

The graph is spelled out above the `check` target in the `Makefile`. The two
Playwright suites run side by side safely: each has its own ports and its own
output directory under `packages/apps/web/test-results/`.

Run the server (from `backend/`):

```bash
cargo run -p delta-server
```

It listens on `127.0.0.1` only (loopback). Configuration comes from environment
variables, all with local-friendly defaults:

| Variable | Default | Purpose |
|----------|---------|---------|
| `DELTA_PORT` | `7878` | TCP port |
| `DELTA_IDENTIFIER` | `io.github.x7c1.delta` | the name the server runs under: it names the default data directory and the default tmux socket (`make dev` sets `io.github.x7c1.delta.dev`; the desktop app uses its bundle identifier and ignores this variable) |
| `DELTA_DATA_DIR` | `<platform data dir>/<identifier>` | the directory every file the server writes lives in (layout below); the platform data dir is `~/Library/Application Support` on macOS and `$XDG_DATA_HOME` or `~/.local/share` on Linux |
| `DELTA_HOOK_SECRET` | recorded in the hook state file | the secret every hook URL carries; overrides the recorded one without replacing it. Must be 64 lowercase hexadecimal characters (the form Delta mints), or the server refuses to start; removed from the environment the server's children inherit once read |
| `DELTA_HOME` | `$HOME/.delta` (`scripts/dev.sh`: `$HOME/.delta-dev`) | Delta's home: the directory holding Delta's own clones (`<home>/repos/<owner>/<repo>`, listed in the Repository tab like a clone root's children) and, by default, the per-session worktrees (`<home>/worktrees`); deliberately outside any repo tree. Erasing everything removes it once it is empty, when the worktrees are under it |
| `DELTA_WORKTREE_BASE` | `<home>/worktrees` | overrides the base directory for per-session git worktrees (`<base>/<repo>-<session-id>`) under the home, for the worktrees alone (Delta's clones stay under the home); deliberately outside any repo tree so the worktree does not inherit a surrounding `CLAUDE.md`/settings |
| `DELTA_TMUX_SOCKET` | the identifier | dedicated tmux socket (`tmux -L <socket>`) for Delta's sessions, isolated from your default tmux server |
| `DELTA_RELEASE_FEED_URL` | `https://api.github.com/repos/x7c1/delta/releases/latest` | where the server asks, in the background, for the newest published release, to tell the browser footer about a newer one (schedule and failure handling in [`GET /api/latest-release`](../api/settings.md#get-apilatest-release)); set to the empty string, the check is off and the server never asks (the fake-mode e2e harness does so, so CI never reaches GitHub). Another URL must be `https://`, and only a `local` build ([build origin](#build-origin)) honours it: a `release` build, and any build given a URL that is not `https://`, ignores it with a warning and asks the default |

The server creates the data directory (owner-only) at startup — or makes the
default one owner-only when it already exists — and derives every path it
writes from it, in one place (`delta_bootstrap::DataLayout`):

```text
<data dir>/
  auth-token               the running delta-server's bearer token, owner-only, removed on a clean stop (not written by the desktop app)
  delta.db                 SQLite overlay (with its -wal/-shm and .bak-v<N> siblings)
  delta-hook-state.json    the hook secret and the desktop app's port, kept across restarts
  settings/<port>.json     the Claude Code settings handed to `claude --settings`
  settings/<port>-<endpoint>.curl  the hook URL a command entry of those settings reads with `curl -K`, owner-only (it carries the hook secret)
  settings/<port>-board-plugin/      the board plugin handed to `claude --plugin-dir`: the board skill and `bin/delta-board`, rewritten at start
  settings/<port>-board-credentials/ one board credentials file per launched Claude session, owner-only, removed when the session ends
  tmux.conf                the configuration Delta's tmux server starts with
  updates/                 the newer release the desktop app downloaded and verified (created by the download; emptied of releases not newer than the running one at startup)
```

Why the hook state file exists is in
[local run](local-run.md#the-desktop-app). Per-session git worktrees and
Delta's own clones stay under Delta's home (`DELTA_HOME`; worktrees under
`DELTA_WORKTREE_BASE` when that is set), outside the data directory on purpose:
they are paths you see, which git metadata and Claude Code's trust
configuration record.

The server owns the `claude` session lifecycle: it boots fine with no tmux
session present and spawns nothing on startup or page load. A session is spawned
lazily by the composer's first Send. Each spawn gets its own tmux session, named
after a Delta-minted token (`delta-<n>`), running `claude` in the directory or
repository the user chose (a session cannot start without one) with Claude Code
hooks pointed back at this server. Naming the
tmux session after a Delta-owned token (never Claude's `session_id`) is what lets
a closed conversation be resumed (`claude --resume <id>`) under a fresh tmux
session without a name collision. Open/closed is in-memory, except that a
session's row remembers the tmux pane it is bound to: after a restart the server
re-adopts each remembered pane still running before it serves anything, and every
other persisted conversation is "closed" until it is resumed. Authentication is
assumed — the server relies on a cached Claude Code token (or
`CLAUDE_CODE_OAUTH_TOKEN`) and never runs interactive OAuth.

### Desktop shell (`delta-desktop`)

`backend/crates/apps/delta-desktop` is a Tauri v2 shell that runs `delta-server`
inside its own process on a free loopback port and opens one window on it,
serving the built SPA (`embed-web`). It is a launcher only: the page talks to
the server over plain HTTP exactly as a browser does, with no Tauri IPC. It is
single-instance, scoped by the app's identifier: a second launch focuses the
running window and exits, so it cannot start a rival server on the same database
and tmux socket, nor take over the hook port the running copy holds. On Linux
the lock is `tauri-plugin-single-instance`, which holds a name on the session
D-Bus. On macOS it is the shell's own (`src/single_instance/`): a Unix socket
named `<identifier with . and - as _>_si.sock` in the per-user temporary
directory macOS assigns (`confstr(_CS_DARWIN_USER_TEMP_DIR)`, mode 0700),
because the plugin's socket would sit in `/tmp`, where another user could take
its path first. When that lock cannot be set up, the reason is logged and the
app starts without it.

At startup the shell reads `PATH`, `LANG` and `LC_*` from the user's login
shell (`src/login_env/`) and hands them to the server as values, in the
configuration's `child_env`; the composition root passes them to every gateway
that starts a process, which sets them on each command. Nothing writes them
into the process environment. `delta-server` on its own leaves `child_env` empty, so its
commands inherit the terminal's environment. See
[the desktop app's `PATH` and locale](local-run.md#the-desktop-app) for what the
user sees.

The crate is left out of the workspace's `default-members`, so `cargo build`,
`cargo test` and `cargo clippy` in `backend/` (and `make build` / `make test` /
`make lint`) never build it or need the Linux libraries above. Name it to build
it (`cargo build -p delta-desktop`); `make check` does so in `check-desktop-build`,
and CI does in the job that builds the embedded server.

```bash
make desktop-dev        # build the dev environment's shell, then run it (refuses while make dev runs)
make desktop-dev-build  # build the SPA, then the binary make desktop-dev runs, without starting it
make desktop            # build the installed app, then install it
make desktop-build      # check for the Tauri CLI (and webkit2gtk-4.1 on Linux), build the SPA, then bundle the installed app with cargo tauri build, without installing it
```

Each pair follows one rule: the `-build` target only builds, and the plain one
also takes the result to where you use it. `make desktop-dev` runs the debug
binary from `backend/target/` — nothing is installed. `make desktop` installs
the bundle: on Linux it runs `sudo apt install --reinstall` on the new `.deb`
(reinstall, because a local build keeps the release's version number, which
`apt` would otherwise treat as already installed), installing from a copy in a
private temporary directory that `apt`'s unprivileged `_apt` user can read; on
macOS it replaces
`/Applications/Delta.app`. A running Delta keeps the old build until you quit it
and start it again.

The two pairs build two different apps. `make desktop-build` bundles the installed
app, with `tauri.conf.json`'s identifier `io.github.x7c1.delta`. `make
desktop-dev` is the dev environment — the one `make dev` runs — seen through the
desktop shell instead of the browser: `make desktop-dev-build` builds a debug
`delta-desktop` whose identifier is `io.github.x7c1.delta.dev`, so its app data
directory (webview storage included), its single-instance scope and, on Linux,
its window's identity are its own, and it neither focuses nor disturbs a running
installed app. The window's identity follows the identifier because `main.rs`
sets GLib's program name to it before GTK starts — GTK 3 takes the Wayland app
ID from the program name — and `tauri.conf.json` sets `app.enableGTKAppId`, so
the GTK application ID is the identifier too. GNOME groups windows by that ID,
so the two apps get separate dock icons. The override is the `TAURI_CONFIG`
environment variable (`{"identifier": …}`), which
tauri-build and `generate_context!` merge over the config files at compile
time; a plain `cargo build` honours it, so the dev build needs neither the Tauri
CLI nor a second config file. `scripts/dev.sh --desktop-build` sets it, and
`scripts/dev.sh --desktop` then runs the binary on `make dev`'s port; its
identifier already gives it `make dev`'s data directory and tmux socket.
How the two environments relate is in
[local-run.md](local-run.md#two-environments-the-installed-app-and-the-dev-environment).

The icons come from one source, `assets/icon/delta.svg`. `make icons`
(`scripts/gen-icons.sh`, which needs the Tauri CLI and python3) derives the
installed app's `icons/`, the dev build's `icons-dev/` and the web app's
`public/favicon.svg` and `favicon-32.png` from it; the outputs are committed, so
rerun it after changing the SVG and commit what it writes. `icons-dev/` is the
same set with a badge — an orange disc with a "D" in the bottom-right corner —
and the dev build selects it through the same `TAURI_CONFIG` override, so the
icons compiled into the debug binary carry the badge: on macOS, where the dev
binary is not an `.app` bundle, the Dock and the app switcher show its embedded
`icons-dev/icon.icns`; on Linux its window icon is `icons-dev/icon.png` (the
first PNG in the list). The `.icns` (macOS) is deliberately the source shrunk to 80 %
on a transparent canvas, because the Dock expects that margin and a full-bleed
icon looks larger than its neighbours; the other formats are full-bleed.
macOS 26 reads the installed app's tile from an `Assets.car` instead, compiled
from the Icon Composer icon `icons/icon.icon`: an app with only an `.icns` gets
a glass finish drawn over it there, which blurs the triangles' edges.
`tauri.macos.conf.json` lists `icons/icon.icon`, and the Tauri CLI compiles it
with Xcode's `actool` (26 or later) when it bundles on macOS (2.12.6 or later:
earlier versions' `actool` call fails under tauri-action on CI). The `.icns`
stays for macOS before 26, and for the dev build, which is not an `.app`
bundle.
`icons/128x128@2x.png` is listed by `tauri.macos.conf.json` only, for the macOS
bundle: Tauri's Debian bundler installs an `@2x` PNG under the hicolor theme as
`256x256@2`, a 256 px icon for scale 2, which GNOME Shell takes as a 512 px icon
and scales down from the wrong size, blurring it in the Activities overview and
the app switcher at fractional scales. So `tauri.conf.json`, which the `.deb`
uses, leaves it out, and a test in `delta-desktop` (`tests/bundle_icons.rs`)
refuses an `@2x` PNG there.

`check-desktop-build` builds the shell with `TAURI_CONFIG` unset, i.e. the
installed app's configuration, into the same `backend/target/debug/delta-desktop`.
tauri-build reruns when `TAURI_CONFIG` changes, so after `make check` the next
`make desktop-dev-build` recompiles the `delta-desktop` crate alone (a few
seconds), and the other way round; neither reuses a binary built with the other
identifier.

`make desktop-build` (and so `make desktop`) needs the Tauri CLI, installed once:

```bash
cargo install tauri-cli --version '^2.12.6' --locked
```

It checks for it before building anything (`scripts/desktop-preflight.sh`),
together with, on Linux, the WebKitGTK development files
(`pkg-config --exists webkit2gtk-4.1`), and stops at once naming what is
missing: the install command above, or `scripts/setup-system.sh`, which
installs the desktop shell's libraries on Debian/Ubuntu. Without the check the
build would find out only after the web app and the licence list, minutes
later. On Linux it then links and runs a small WebKitGTK program through cargo,
and stops if that does not start, which catches the compiler problem described
next. `make desktop-preflight-test` runs the check against stub `cargo`,
`pkg-config` and `uname`, and is part of `make check`.

On Linux, every build of `delta-desktop` links with whatever `cc` is first on
`PATH`. If that is another toolchain's compiler — for example a Nix `gcc`
wrapper — the binary gets that toolchain's dynamic loader as its interpreter,
which does not read the system library cache, so it fails to start with
`error while loading shared libraries: libpango-1.0.so.0` (while `ldd` still
looks fine). That hits both the installed `.deb` (`make desktop`) and
`make desktop-dev`. `make desktop` stops before building in that case;
`make desktop-dev` does not check. Point the builds at the system compiler, best
in the gitignored `local.mk` (see `local.mk.example`). Export it for every
target, not only the desktop ones: `make check` builds the same debug
`delta-desktop` as `make desktop-dev`, and a compiler that differs between the
two would make each rebuild the C dependencies the other just built.

```make
export CC := /usr/bin/gcc
export CXX := /usr/bin/g++
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER := /usr/bin/gcc
```

Check a build with
`readelf -l backend/target/debug/delta-desktop | grep interpreter` (or
`target/release/` for the bundle); it should print
`/lib64/ld-linux-x86-64.so.2`.

The bundles land under `backend/target/release/bundle/` (`macos/Delta.app` and
a `.dmg` on macOS; a `.deb` on Linux). On macOS the `.dmg`
step lays out the image's Finder window through AppleScript, so it needs your
terminal to be allowed to control Finder (System Settings → Privacy & Security →
Automation; macOS asks the first time). Without that permission the step fails
or hangs after `Delta.app` has already been written, which is enough to run the
app. Where the app keeps its data, and how it finds `tmux` and `claude` when
launched from Finder or a desktop file, is in
[local-run.md](local-run.md#the-desktop-app). Installing and opening a released
bundle is in [the install guide](../install/README.md).

#### Build origin

A desktop app built from a newer tree with `make desktop` carries the same
version and identifier as the release bundle, so replacing it with the release
would roll the tree back. The build therefore records where it was made, at
compile time, from the `DELTA_BUILD_ORIGIN` environment variable
(`delta_server::config::build_origin`):

| `DELTA_BUILD_ORIGIN` when compiling | Build origin |
|-------------------------------------|--------------|
| `release` | `release` |
| unset, empty, or anything else | `local` |

Only the bundle workflow (`.github/workflows/bundle.yml`, its `tauri-action`
step) compiles with `release`; `make desktop-build`, `make desktop-dev`,
`cargo build` and `make dev` all build `local`, so a build can only claim
`release` by asking for it. The value is read when compiling, never at run
time, and changing it rebuilds `delta-server`. `make web-dist` reads the same
variable: with `release` it refuses to write an incomplete
[licence list](#third-party-licences), and it gives the page the version string
below, which the page sends with
[the failures it reports](logging.md#failures-in-the-page). Set the same value
when building the page and when compiling the server, or the two show different
builds in the log although they come from the same tree.

The build origin decides the version
[`GET /api/version`](../api/settings.md#get-apiversion) answers, and so the
navigator footer shows: `v<version>` for a `release` build, and
`v<version>+dev.<short-sha>` for a `local` build in any profile, so a desktop
app rebuilt locally shows the commit it was built from.

With the launcher — the desktop shell builds its configuration through
`config_from_env_for`, the CLI through `config_from_env` — it decides what
[`GET /api/latest-release`](../api/settings.md#get-apilatest-release) offers
next to a newer-release notice: **Update** for a desktop `release` build (only
when the release has an asset for this platform, Linux x86_64 or macOS
aarch64), a hint to rebuild for a desktop `local` build, and nothing for the
CLI server. The server refuses
[`POST /api/latest-release/download`](../api/settings.md#post-apilatest-releasedownload)
in the last two cases whatever the page shows.

To try Update locally, temporarily set the workspace version (`version` under
`[workspace.package]` in `backend/Cargo.toml`) below the latest release and run
`DELTA_BUILD_ORIGIN=release make desktop-dev` (which needs
[`cargo-about`](#third-party-licences)). The dev build keeps its own data
directory, so the download lands in that directory's `updates/`, not the
installed app's. The next build without the variable is `local` again.
Install needs the update helper and its polkit policy where the `.deb` puts
them, so try it with a `.deb` built by `DELTA_BUILD_ORIGIN=release make
desktop` (installed over the app; run it with `DELTA_DATA_DIR` pointing at a
scratch directory to keep your data out of it), not with `make desktop-dev`.

On Linux the `.deb` also carries Delta's update helper
(`backend/crates/apps/delta-update-helper`), the one program that runs as root
to install an update, at `/usr/lib/delta-desktop/delta-update-helper`, and
the polkit action that allows it
(`backend/crates/apps/delta-desktop/linux/io.github.x7c1.delta.update.policy`),
both listed in `tauri.linux.conf.json`'s `bundle.linux.deb.files`. Tauri does
not build the helper: `make desktop-build` and the bundle workflow run `cargo
build --release -p delta-update-helper` first, and the bundle takes it from
`backend/target/release/`. Why it exists and what it checks is in
[the security guide](../security.md#updates).

The Debian package is named `delta-desktop`, like the command it installs, not
`delta`: Ubuntu's archive already has an unrelated `delta` package, and apt
would treat ours as a version of it. Tauri derives the package name (and the
`.deb` file name) from `productName` and has no deb-specific override, so
`tauri.linux.conf.json`, which Tauri merges over `tauri.conf.json` on Linux
only, sets `productName` to `delta-desktop`. The name users see stays `Delta`:
the desktop entry template (`linux/delta-desktop.desktop`, a copy of Tauri's
default) names the application menu entry, the window title is set in
`main.rs`, and macOS still builds `Delta.app`. The template's `StartupWMClass`
is the installed app's identifier, written literally since the template has no
variable for it: it is what ties the installed app's window (whose app ID is
the identifier) to the entry's name and icon, so it must change with
`identifier`. The dev build has no desktop entry, so its window matches none
and GNOME never raises it for "Delta".

### Reading the SQLite schema

The schema has no single file to open: it is built by replaying the migration
ladder in `backend/crates/gateway/delta-sqlite/src/migrations/`, one module per
schema subject. To read the whole thing at once, dump it from a database the
ladder built — `make dev`'s is `delta.db` in its data directory
(`~/.local/share/io.github.x7c1.delta.dev/` on Linux,
`~/Library/Application Support/io.github.x7c1.delta.dev/` on macOS):

```bash
sqlite3 delta.db .schema
```

That is true by construction — it is the schema delta is actually running
against, including every migration step this particular file has been through.
`sqlite3 delta.db 'PRAGMA user_version'` shows which generation it is stamped
at. For when a change needs a migration step and when it may ask for a reset,
see the [compatibility policy](../compatibility.md).

Pulling a change that adds a step migrates the file in place on the next server
start — there is no command to run. A *destructive* step (the first is v6)
additionally leaves `delta.db.bak-v<source version>` beside it, removed only
by `make reset`. That snapshot is also the way back: the ladder
runs forward only, so an older checkout refuses to open a database a newer one
migrated, and the error it prints offers `make reset` — which deletes the
thread overlay and the send queue with it. To keep those, stop the server,
remove `delta.db` with its `-wal`/`-shm` sidecars, and put the `.bak-v<n>` copy
back in its place.

### Vendored `codex app-server` schema

`backend/crates/gateway/codex-agent/vendor/app-server-schema/` holds the JSON
Schema of the Codex app-server protocol, generated from a pinned Codex CLI and
stored key-sorted. Re-vendor it with `make vendor-codex-schema` (needs that
Codex CLI installed; `DELTA_CODEX_BIN` overrides the binary) rather than by
running the generator by hand: its output order is unstable, and the target
normalises the files so the diff shows the protocol changes instead of
reorderings. `make vendor-codex-schema-check` fails when a vendored file has
left that form — `make check` and CI's backend job both run it, and it needs
only `jq`. `make vendor-codex-schema-test` exercises the re-vendor path against
a stub generator, so it needs no Codex CLI at all.

Why the files are stored that way, which generator outputs are vendored, and
what to bump when the pinned version moves live in that directory's
[README](../../../backend/crates/gateway/codex-agent/vendor/app-server-schema/README.md).

## Frontend (`frontend/`)

The `frontend/` directory is the pnpm workspace root. pnpm is provided by
corepack from the `packageManager` field — run `corepack enable` once if pnpm is
not on your PATH. Install dependencies once with `pnpm install` from `frontend/`.

The quality gate (build, typecheck, test, and `lint` = ESLint +
dependency-cruiser) is covered by `make check` — which also runs both Playwright
suites — or by the individual `make build` / `make test` / `make lint` targets
when a faster loop is wanted.

The file-length check, `check-frontend-file-length`, fails when a tracked
`*.ts` / `*.tsx` file under `frontend/` is longer than 1000 lines, and names
each one. A file that long mixes responsibilities, so split it into sibling
modules that each own one: a component's sub-components, the hooks that hold
its state and its pure helpers; an API client or mock module's resources; a
test file's behaviours, one `*.test.ts(x)` per behaviour with the setup they
share in a `*.testkit.ts(x)` beside them. Pick the seams from what the code
does, not from line counts — a module that ends near the limit is a sign the
seam is wrong. A generated file that crosses the limit is exempted by its path
in `FRONTEND_FILE_LENGTH_EXCLUDE` in the `Makefile`. The check needs no build;
it is part of `make check`, and CI's frontend job runs it too.

The `@delta/web` build fails when a JavaScript chunk exceeds its budget: the
one given in `CHUNK_BUDGETS_KB` for a chunk listed there (ELK's), and 1250 kB
(`BUNDLE_BUDGET_KB`) for every other chunk; the error names the constant whose
limit a chunk exceeded. Both live in `frontend/packages/apps/web/vite.config.ts`,
whose comment explains why the main chunk is deliberately unsplit and only the
board pane loads lazily. `make check`, CI and `make web-dist` therefore all catch a dependency that
bloats the bundle.

### TypeScript configs

Vitest, Vite and Playwright strip types without checking them, so `tsc` is the
only type check, and every `.ts` / `.tsx` file in a package must belong to one
of its configs. Each package under `frontend/packages/` uses the same layout:

| File | Covers | Emits |
|---|---|---|
| `tsconfig.json` | Nothing itself: a solution config whose `references` list the package's other configs | — |
| `tsconfig.build.json` | The package's entry point (`src/index.ts`; `src/main.tsx` in `@delta/web`) and everything it imports | `dist/` (`dist-types/` in `@delta/web`) |
| `tsconfig.test.json` | All of `src/`, tests and test helpers included; extends the build config | nothing |
| `tsconfig.node.json` | Files outside `src/` that run under Node: tool configs (`vite.config.ts`, `vitest.config.ts`, `playwright*.config.ts`), the Playwright suites and their helpers, the licence collection (`licenses/`), the source map tools (`source-maps/`). Only in packages that have such files | nothing |

The build config lists entry points in `files` rather than all of `src` so that
tests never reach the emitted output; the test config is what makes sure no
file in `src` goes unchecked. Configs do not use `exclude`: a file is left out
of one config only because another one covers it. `build` runs
`tsc -p tsconfig.build.json`; `typecheck` runs `tsc -b --noEmit`, which checks
every config the solution lists. Packages do not reference each other's
configs — they import one another's built `dist/`, and `pnpm -r` builds them in
dependency order. A new package copies this layout and adds its configs to its
`tsconfig.json`.

### Reporting failures and framing regions

The web app reports a failure through `reportError` and `reportWarning` in
`src/reporting/report.ts` (paths here are under `frontend/packages/apps/web/`),
never through `console`: ESLint refuses `console` in `src/` outside
`src/reporting/consoleSink.ts` and tests. Pass what was caught as it is, not its
message, so that the report keeps its stack and `cause`, plus short facts such
as a board's path. A `catch` that recovers from something expected, such as
`localStorage` being unavailable, reports nothing.

Each report starts with an operation name: a dotted, lowercase literal such as
`board.layout`, listed in `OperationName` in `src/reporting/failureReport.ts`.
It is what to search reports for, so do not rename one because code moved.

A report goes to the console and, outside mock mode, to the server's log
(`createServerSink.ts`; the lines are described in
[logging.md](logging.md#failures-in-the-page)). `failureReportBody.ts` decides
what of it may leave the page
([log hygiene](../security.md#log-hygiene)).

Errors that no code catches reach the reporter through the handlers below, so a
feature does not need a `catch` only to report. Each handler is connected once,
where the app starts, and none reports an error that was reported already:

| Where | Operation |
|---|---|
| React's root (`reactRootOptions`) | `react.uncaught`; a crash a boundary caught is that boundary's to report |
| `window`'s `error` and `unhandledrejection` (`reportWindowFailures`) | `window.error`, `window.unhandled-rejection` |
| The query and mutation caches (`reportingCaches`) | `query.fetch`, `mutation.run`; not for an `ApiError`, which is the server's own answer |
| Startup (`startApp` in `src/startup.ts`), which also shows a page with a reload button | `app.startup` |

The first three are in `src/reporting/entryPoints.ts`.

`RegionFrame` (`src/reporting/RegionFrame.tsx`) fences a region of the screen:
an `ErrorBoundary` that reports a crash under the region's name with React's
component stack, and a `Suspense` for code still loading. Every region of the
screen is in one; use it instead of an `ErrorBoundary` of your own.

- `crashed` is a `RegionNotice`, which says what could not be displayed and
  offers to try again and, for a region that can be closed, to close it. After a
  try that crashed again, it says that it failed again. Put beside it what can be
  reached only from the region: next to the session list's notice are the buttons
  for a new session and the settings.
- `resetKey` is what the region shows (the focused session): a crashed region is
  rendered again when it changes.
- What a region remembers choosing (the board, the settings category, the
  new-session tab) has a frame of its own inside the region's, reset by the
  choice, so that one that crashes leaves the others to choose from. Its
  `details` name the choice in the report.
- `onCrash` settles what the region left waiting, as the launch-trust
  confirmation cancels its question, or forgets what would crash it again, as
  the board forgets which comments were open.
- Code loaded lazily goes through `reloadableLazy`, since `React.lazy` never
  loads again after a failure. WebKit, which the installed app runs in, does not
  either until the page is reloaded: when `loadFailed()`, give the notice
  `onReload` too.

### Generated wire bindings (`@delta/wire-gen`)

`frontend/packages/gateway/wire-gen` contains TypeScript generated from the
backend's wire contract (the `delta-wire` crate): the REST request/response
shapes, the `SessionEvent` union, and the `EVENT_KINDS` const. Never edit the
files under `src/generated/` by hand —
change the Rust types and run `make gen` to regenerate, then commit the result.
`make gen-check` (part of `make check`, and run by CI) generates the bindings
into a temporary directory and fails when they differ from the files on disk,
so stale bindings cannot land. It writes nothing and ignores git, so it passes
as soon as `make gen` has run — before the result is committed; CI's clean
checkout is what makes sure it is committed.

### Run the UI against mocks (no backend needed)

MSW mocks the REST API and a fake event source replays the WebSocket stream, so
the full UI runs without the backend — no tmux or `claude` required:

```bash
make mock    # → http://localhost:5173
```

`make mock` builds the workspace libraries first (the dev server resolves them
from built output), then starts the mock-mode dev server with `--force` so the
freshly built libs are re-optimized and served.

### Run the UI against the real backend

Start the server (see Backend), then:

```bash
pnpm --filter @delta/web dev
```

Vite proxies `/api`, `/ws`, `/pty`, and `/comms` to `127.0.0.1:7878` by default;
if the server runs elsewhere, start the dev server with the same `DELTA_PORT`
and the proxy follows it.

### Notes

- The web dev server resolves workspace libraries from their built output. After
  editing a library package (`@delta/model`, `@delta/ui-kit`, `@delta/api-client`)
  rebuild it, or run a watch in another terminal:
  `pnpm -r --parallel exec tsc -b --watch`. Editing `@delta/web` sources
  hot-reloads directly.
- `esbuild` and `msw` build scripts are allow-listed in `pnpm-workspace.yaml`
  (`allowBuilds`); pnpm does not run dependency build scripts by default.

## Workflows and dependency audit

Workflows name actions by full version (`actions/checkout@v7.0.1`), and
`.github/workflows/actions.lock` pins each of them, and the actions they use in
turn, to a commit. GitHub runs the locked commit, so moving a tag does not
change what runs. After changing a `uses:`, regenerate the lockfile with the
version of `gh actions-lock` that CI's `workflow-pins` job installs:

```sh
gh extension install github/gh-actions-lock --pin v0.5.1
gh actions-lock
```

CI verifies the lockfile against GitHub in that job.

The lockfile does not cover reusable workflows called from another repository.
Those are referenced by a full 40-character commit SHA, with the release it was
taken from in a trailing comment:

```yaml
uses: x7c1/colophon/.github/workflows/release-plan.yml@81873e669905f6c336a90b9de65b3ac8863a493d # v0.5.0
```

`make check-workflow-pins` (`scripts/check-workflow-pins.sh`) fails, naming
each offender, on such a reference that is not a SHA or lacks the comment;
actions and local reusable workflows (`./...`) are exempt. It and its test
(`make check-workflow-pins-test`) are part of `make check` and of CI's
`workflow-pins` job. Dependabot (`.github/dependabot.yml`) proposes the new
version and lockfile entry when an action releases, and weekly updates for the
cargo and npm dependencies and for the pinned Rust toolchain (see
[Rust toolchain](#rust-toolchain)). Minor and patch updates of each ecosystem
come as one grouped PR; a major update comes as a PR of its own, so a failure
names the dependency that caused it. Security updates are never grouped.

CI's `audit` job checks the shipped dependencies for known advisories:
`cargo deny check advisories` against the RustSec database, configured by
`backend/deny.toml` (vulnerable, unsound, unmaintained and yanked crates all
fail; each ignored advisory carries the reason no compatible update fixes it),
and `pnpm audit --prod` for the frontend. `make audit` runs the same two
commands locally (one-time: `cargo install cargo-deny --locked`). Both fetch
advisory data over the network, and their verdict changes when an advisory is
published rather than when the code does, so the audit runs in CI and on
demand, and is not part of `make check`.

## Third-party licences

The bundles contain compiled crates and bundled npm packages whose licences ask
for their text to be distributed too. Settings → About shows them, together
with Delta's own licence. The list is one file,
`third-party-licenses.json` in the web app's `dist/`, which `embed-web`
compiles into the server like the rest of `dist/`. Every `make web-dist` (and
so every target that embeds the app) generates it; it is never committed, so a
dependency update leaves nothing to regenerate. `make dev`, `make mock` and a
plain `pnpm build` have no list, and About says so.

`frontend/packages/apps/web/licenses/` holds the collection. `collect.ts`, which
Node runs directly after the build (22.18 or later), merges:

- **npm** — the packages Vite's `build.license` lists as bundled, plus those
  only a Web Worker imports, which `workerPackages.ts` adds because a worker is
  a build of its own.
- **Rust** — what `cargo-about` reports for `delta-desktop` and
  `delta-update-helper`, configured by `backend/about.toml` to cover every
  bundled platform, so each platform shows the same list. Where it recognises
  no licence file in a crate, it gives the licence's standard text, which names
  no copyright holder; the crate's own licence files are used instead if it has
  any. Install it once:

  ```bash
  cargo install cargo-about@0.9.3 --locked --features cli
  ```

- **The Rust standard library** — compiled into every binary, but not in
  `cargo-about`'s report, which covers the dependency graph alone. Its entry,
  `Rust standard library` at the rustc version, holds the notice the toolchain
  carries for the standard library and the crates it vendors:
  `share/doc/rust/COPYRIGHT-library.html` under `rustc --print sysroot`, read
  from the repository so that `rust-toolchain.toml` picks the toolchain. The
  file belongs to the `rustc` component, which every rustup profile installs,
  so it is wherever the toolchain is; it is not committed, because it changes
  with the toolchain. `rustStandardLibrary.ts` reads it, and `htmlToText.ts`
  turns its HTML into plain text (headings, paragraphs, list items and `<pre>`
  blocks kept as lines, link targets kept where the link text does not give
  them, tags dropped, entities decoded), so no markup reaches the page. The
  collection fails if the text gives an absolute path of the build machine.
  The notice is about 1.4 MB of text, nearly three quarters of the list.
- **The supplement** — `supplement.ts`, for what those lack (below).

Without `cargo-about`, `make web-dist` still succeeds: it leaves the Rust
packages out, marks the list incomplete, which About tells the user, and prints
the install command. Without the standard library's notice (no `rustc`, or no
file under the sysroot) it likewise leaves that entry out, marks the list
incomplete and prints what is missing. With `DELTA_BUILD_ORIGIN=release` either
is an error.
`make licenses-check` runs the collection that way; CI's `audit` job runs it on
every pull request. It is not part of `make check`, which must not need
`cargo-about`.

The collection fails, naming the package, in these cases:

- **The licence is not allowed.** The allowed licences are `accepted` in
  `backend/about.toml` for crates and `allowedLicenses.ts` for npm packages.
  First check that the licence is compatible with Delta's GPL-3.0-only and that
  showing its text is all it asks for. If so, add its SPDX identifier to the
  list; if not, do not take the dependency. When a package offers several
  licences and one is unusable for Delta, name the one Delta takes under
  `chosen` in the supplement, as for elkjs, and About states it.
- **There is no licence text, or it has an unfilled placeholder** such as
  `<year> <copyright holders>`. The published package has no licence file, or
  one nobody filled in. Copy the licence file from the package's repository
  into `notices/` and name it under `notices` in the supplement. If the
  repository has no copyright notice either, do not make one up: say so at the
  top of the file, above the standard text, as for `is-node-process`.

The supplement also names npm packages that reach the output without a
JavaScript module (`unlistedNpmPackages`): Tailwind CSS, whose base styles are
in the built CSS. Add a package there when its CSS or assets are bundled but its
code is not. The collection reports a notice that no package needs any more;
remove it.

The `.deb` also installs `/usr/share/doc/delta-desktop/copyright`
(`backend/crates/apps/delta-desktop/linux/copyright`), which names Delta's
licence and source and points to About for the rest.
