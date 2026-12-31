# Delta — unified entry point.
#
# Run `make help` (the default) for the full target list. Every target wraps an
# existing entry point (scripts/dev.sh or the per-part cargo/pnpm commands) so
# the repo has one place to run things from: the repo root.

# Optional host-specific overrides (gitignored). Use it to `export` env vars every
# target should inherit — e.g. a linker override on hosts where the default `cc`
# cannot link macOS binaries. See local.mk.example. Missing file is fine (`-`).
-include local.mk

.DEFAULT_GOAL := help

## help: list available targets
.PHONY: help
help:
	@awk '/^## / { sub(/^## /, ""); i = index($$0, ": "); printf "  \033[36m%-8s\033[0m %s\n", substr($$0, 1, i - 1), substr($$0, i + 2) }' $(MAKEFILE_LIST)

# --- Run the full local loop (backend + frontend + claude/tmux) ---------------

## dev: start the full local loop (server + web dev server) on the dev data directory (identifier io.github.x7c1.delta.dev)
.PHONY: dev
dev:
	scripts/dev.sh

## mock: frontend-only mock-data mode (no backend/tmux/claude) at http://localhost:5173
.PHONY: mock
mock:
	cd frontend && pnpm -r build && VITE_API_MOCK=1 pnpm --filter @delta/web dev --force

## open-url: print a new link (one-time code) that opens the `make dev` app in a browser, from the running server — no restart
.PHONY: open-url
open-url:
	@scripts/dev.sh --open-url

## down: stop the dev environment (the server or a running `make desktop-dev` on port 7878, the web dev server, spawned tmux sessions)
.PHONY: down
down:
	scripts/dev.sh --down

## reset: stop the loop and delete the dev data directory's database (empty schema on next start)
.PHONY: reset
reset:
	scripts/dev.sh --reset

# --- Serve the built frontend from delta-server --------------------------------

## web-dist: build the web SPA (and the workspace libraries it needs) into frontend/packages/apps/web/dist for the embedded server, with the licence list Settings → About shows (complete only with cargo-about installed and the Rust toolchain's standard library notice found; DELTA_BUILD_ORIGIN=release refuses an incomplete one), and keep its source maps outside the checkout for `make resolve-stack`
# Mock mode and a foreign API base are dev-only knobs: unset them so an exported
# value in the caller's shell cannot leak into the build the server embeds.
# The maps are moved out before the licences are collected, so that a release
# build refused for an incomplete list has still made its maps.
.PHONY: web-dist
web-dist:
	cd frontend && env -u VITE_API_MOCK -u VITE_API_BASE_URL DELTA_WEB_SOURCE_MAPS=1 pnpm --filter "@delta/web..." build
	cd frontend && pnpm --filter @delta/web run keep-source-maps
	cd frontend && pnpm --filter @delta/web run collect-licenses

## resolve-stack: read a frontend stack, or a line of the server's log, from standard input and print it with the places in the source (needs the source maps `make web-dist` keeps; see docs/guides/development/logging.md)
# Not through pnpm, which prints its own lines to standard output.
.PHONY: resolve-stack
resolve-stack:
	@node frontend/packages/apps/web/source-maps/resolve.ts

## server-embedded: release-build delta-server with the built SPA compiled in (`embed-web`); serves the app at http://127.0.0.1:7878/
.PHONY: server-embedded
server-embedded: web-dist
	cd backend && cargo build -p delta-server --features embed-web --release

# --- Desktop app (Tauri shell around the embedded server) ---------------------

## desktop-dev: the dev environment in the desktop shell — refuse if `make dev` (port 7878) is up, `make desktop-dev-build`, then run it on make dev's data directory, tmux socket and port
# scripts/dev.sh owns the dev environment's values (the dev identifier, which
# names the data directory and tmux socket, and the port), so `make dev` and
# this target cannot drift. The preflight runs first so a running dev environment is reported
# before a long build, and `--desktop` checks the port again right before it
# launches.
.PHONY: desktop-dev
desktop-dev:
	scripts/dev.sh --desktop-preflight
	$(MAKE) --no-print-directory desktop-dev-build
	scripts/dev.sh --desktop

## desktop-dev-build: build the SPA, then the debug delta-desktop `make desktop-dev` runs (identifier io.github.x7c1.delta.dev, set through TAURI_CONFIG — see scripts/dev.sh) without starting it
.PHONY: desktop-dev-build
desktop-dev-build: web-dist
	scripts/dev.sh --desktop-build

## desktop: build the installed app (make desktop-build), then install it — Linux: `sudo apt install --reinstall` the new .deb; macOS: replace /Applications/Delta.app (restart a running Delta afterwards: with an unchanged version it keeps handing the old icon to the Dock and Cmd-Tab, which `killall Dock` does not fix)
# --reinstall because a local build keeps the release's version number, which
# apt would otherwise treat as already installed. The newest .deb is the one
# just built; older ones may still sit in the bundle directory. apt reads the
# file as its unprivileged `_apt` user, which usually cannot reach a checkout
# under the home directory, so the .deb is installed from a copy in a fresh
# `mktemp -d` directory: owned by us and closed to other users' writes, so the
# file root installs cannot be swapped, but 0755 so `_apt` can read it.
DESKTOP_BUNDLE_DIR := backend/target/release/bundle
.PHONY: desktop
desktop:
	@case "$$(uname -s)" in Linux|Darwin) ;; *) echo "desktop: installs on Linux and macOS only; use make desktop-build" >&2; exit 1;; esac
	$(MAKE) --no-print-directory desktop-build
	@if [ "$$(uname -s)" = Darwin ]; then \
	  test -d "$(DESKTOP_BUNDLE_DIR)/macos/Delta.app" || { echo "desktop: $(DESKTOP_BUNDLE_DIR)/macos/Delta.app was not built; leaving /Applications/Delta.app as it is" >&2; exit 1; }; \
	  echo "Installing $(DESKTOP_BUNDLE_DIR)/macos/Delta.app to /Applications"; \
	  rm -rf /Applications/Delta.app && ditto "$(DESKTOP_BUNDLE_DIR)/macos/Delta.app" /Applications/Delta.app; \
	else \
	  deb="$$(ls -t $(DESKTOP_BUNDLE_DIR)/deb/delta-desktop_*.deb | head -n 1)"; \
	  dir="$$(mktemp -d)" && trap 'rm -rf "$$dir"' EXIT && chmod 755 "$$dir" && \
	  cp "$$deb" "$$dir/" && sudo apt install --reinstall "$$dir/$$(basename "$$deb")"; \
	fi
	@echo "Installed. If Delta is running, quit it and start it again to use the new build."

## desktop-build: check for the Tauri CLI (and on Linux webkit2gtk-4.1, and that a program cargo links starts) first, then build the SPA and bundle the installed app under backend/target/release/bundle/ without installing it (macOS: Delta.app and a .dmg, which needs Xcode 26 or later; Linux: the delta-desktop .deb) (one-time: `cargo install tauri-cli --version '^2.12.6' --locked`)
.PHONY: desktop-build
# TAURI_CONFIG is unset so an exported value (the dev identifier override, say)
# cannot leak into the bundle: releases carry tauri.conf.json's identifier.
# tauri.conf.json lists the "app" target next to "dmg" because the bundler
# deletes the Delta.app it builds for the .dmg unless "app" is requested too,
# and `make desktop` installs that Delta.app.
# On Linux the .deb also carries the update helper, which tauri.linux.conf.json
# takes from backend/target/release/, so it is built first. On macOS the .app
# carries the Assets.car the Tauri CLI compiles with Xcode's actool from
# icons/icon.icon, which tauri.macos.conf.json lists.
# The pre-flight check runs before the web app is built (hence web-dist is a
# sub-make rather than a prerequisite, which `-j` could start alongside it), so
# a missing Tauri CLI or, on Linux, a missing webkit2gtk-4.1 or a compiler whose
# programs do not start stops the build at once with the way to fix it instead
# of minutes later (scripts/desktop-preflight.sh).
desktop-build:
	scripts/desktop-preflight.sh
	$(MAKE) --no-print-directory web-dist
	@if [ "$$(uname -s)" = Linux ]; then cd backend && cargo build --release -p delta-update-helper; fi
	cd backend/crates/apps/delta-desktop && env -u TAURI_CONFIG cargo tauri build

# --- Generated code -----------------------------------------------------------

## icons: regenerate the desktop app icons (icons/, the dev build's badged icons-dev/) and the web favicon from assets/icon/delta.svg (needs the Tauri CLI and python3; the outputs are committed)
.PHONY: icons
icons:
	scripts/gen-icons.sh

## gen: regenerate the TypeScript wire bindings (@delta/wire-gen) from the Rust wire contract
.PHONY: gen
gen:
	cd backend && cargo run -p delta-wire --bin export-ts

## gen-check: fail when the @delta/wire-gen bindings on disk differ from what the Rust contract generates now (generates into a temp dir and diffs; writes nothing, ignores git; part of `make check` and of CI's backend job)
.PHONY: gen-check
gen-check:
	scripts/gen-check.sh

## gen-check-test: exercise gen-check against a stub generator and a throwaway git repo (needs no cargo; part of `make check`)
.PHONY: gen-check-test
gen-check-test:
	bash scripts/tests/gen-check.test.sh

# --- Vendored codex app-server schema -----------------------------------------

## vendor-codex-schema: re-vendor backend/crates/gateway/codex-agent/vendor/app-server-schema from the installed codex (DELTA_CODEX_BIN overrides the binary)
.PHONY: vendor-codex-schema
vendor-codex-schema:
	scripts/vendor-codex-schema.sh

## vendor-codex-schema-check: fail when a vendored codex schema file is not in its pinned key-sorted form (needs only jq; part of `make check` and of CI's backend job)
.PHONY: vendor-codex-schema-check
vendor-codex-schema-check:
	scripts/vendor-codex-schema.sh --check

## vendor-codex-schema-test: exercise the re-vendor script against a stub generator in a throwaway directory (needs no codex; part of `make check`)
.PHONY: vendor-codex-schema-test
vendor-codex-schema-test:
	bash scripts/tests/vendor-codex-schema.test.sh

# --- Workflow and dependency checks -------------------------------------------

## check-workflow-pins: fail, naming each offender, when a `uses:` in .github/workflows/ calls another repository's reusable workflow by anything but a full commit SHA with a `# <version>` comment (actions are pinned by actions.lock; part of `make check` and of CI)
.PHONY: check-workflow-pins
check-workflow-pins:
	scripts/check-workflow-pins.sh

## check-workflow-pins-test: exercise the pin check against throwaway workflow directories (part of `make check` and of CI)
.PHONY: check-workflow-pins-test
check-workflow-pins-test:
	bash scripts/tests/check-workflow-pins.test.sh

## audit: check the dependencies for known advisories — `cargo deny check advisories` (backend/deny.toml) and `pnpm audit --prod` (needs network access and cargo-deny: `cargo install cargo-deny --locked`; CI's audit job, not part of `make check`)
.PHONY: audit
audit:
	cd backend && cargo deny check advisories
	cd frontend && pnpm audit --prod

## licenses-check: collect the licences of everything the bundles ship, as a release build does: fail, naming the package, on a licence that is not allowed or a missing text (builds the web app; needs cargo-about: `cargo install cargo-about@0.9.3 --locked --features cli`; CI's audit job, not part of `make check`)
.PHONY: licenses-check
licenses-check:
	DELTA_BUILD_ORIGIN=release $(MAKE) --no-print-directory web-dist

# --- Quality gate -------------------------------------------------------------

## build: build backend and frontend
.PHONY: build
build:
	cd backend && cargo build
	cd frontend && pnpm -r build

## test: run backend and frontend tests
.PHONY: test
test:
	cd backend && cargo test
	cd frontend && pnpm -r test

## lint: rustfmt + clippy (backend) + eslint & dependency-cruiser (frontend)
.PHONY: lint
lint:
	cd backend && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings
	cd frontend && pnpm -r lint

## check: full pre-PR gate — everything CI runs except the dependency audit and licence check (`make audit`, `make licenses-check`): backend fmt/build/test/clippy/rustdoc/file length + generated-bindings freshness + vendored-schema form + frontend build/typecheck/test/lint/file length + the embedded-server build/test (`embed-web`) + the desktop-shell build/test/clippy + both Playwright suites (needs tmux) + the release version writer's test + the workflow pin check and its test — plus the canary gate's, the re-vendor script's, gen-check's, the test-residue sweep's, the system setup script's and the desktop pre-flight check's own stubbed tests, which CI does not run. A dependency graph: `make -j4 check` runs independent steps concurrently (add `-O` to keep each step's output together)
# The point of this target is that passing it means CI will pass, so it has to
# stay a superset of what the workflow runs — including BOTH Playwright suites.
# The one exception is CI's `audit` job. `make audit` fetches advisory data
# over the network, and its verdict changes when a new advisory is published
# rather than when the code does; `make licenses-check` needs cargo-about,
# which nothing else here does.
# `e2e` is the mock-backed one and `e2e-fake` drives the real backend through
# tmux with the scripted fake agent binaries; they run different specs, so
# leaving either out lets a suite fail in CI that a green local gate claimed to
# cover. For a quick inner-loop check, reach for `build` / `test` / `lint`
# instead — those stay fast on purpose.
#
# The steps are the `check-*` targets below, wired by what each one needs, so
# `make -j check` runs the backend column, the frontend column and the
# standalone script checks side by side:
#
#   check-backend-fmt → check-backend-build → { check-backend-test, check-backend-clippy, check-gen }
#   check-frontend-build → { check-frontend-typecheck, check-frontend-test, check-frontend-lint, check-e2e }
#   { check-backend-build, check-frontend-build } → { check-backend-doc, check-e2e-fake, check-embedded, check-desktop-build }
#   check-backend-file-length, check-frontend-file-length, vendor-codex-schema-check,
#   vendor-codex-schema-test, e2e-real-gate-test, sweep-test-residue-test, gen-check-test,
#   setup-system-test, desktop-preflight-test, set-workspace-version-test, check-workflow-pins,
#   check-workflow-pins-test (no prerequisites)
#
# Without -j, make walks the same graph left to right, which is the serial
# order the gate always had. The cargo steps share backend/target and take
# cargo's own lock on it, so they queue behind each other rather than collide;
# the pnpm steps share nothing cargo writes. The two Playwright suites run on
# their own ports (e2e: 5199; e2e-fake: 5198 + backend 7899, per-run tmux
# socket and temp DB) and write separate output dirs (test-results/e2e/ and
# test-results/e2e-fake/). The standalone targets (`make e2e`, `make e2e-fake`,
# `make gen-check`, …) keep working on their own: the check-* wrappers add the
# ordering, not the behaviour.
CHECK_STEPS := \
	check-backend-test check-backend-clippy check-backend-doc check-backend-file-length check-gen \
	vendor-codex-schema-check vendor-codex-schema-test e2e-real-gate-test sweep-test-residue-test \
	gen-check-test setup-system-test desktop-preflight-test set-workspace-version-test \
	check-workflow-pins check-workflow-pins-test \
	check-frontend-typecheck check-frontend-test check-frontend-lint check-frontend-file-length \
	check-e2e check-e2e-fake check-embedded check-desktop-build

.PHONY: check $(CHECK_STEPS) check-backend-fmt check-backend-build check-frontend-build
check: $(CHECK_STEPS)

check-backend-fmt:
	cd backend && cargo fmt --all -- --check

check-backend-build: check-backend-fmt
	cd backend && cargo build

check-backend-test: check-backend-build
	cd backend && cargo test

check-backend-clippy: check-backend-build
	cd backend && cargo clippy --all-targets -- -D warnings

# Every crate's rustdoc, private items included, with warnings denied
# (docs/guides/development/README.md says why one run suffices). `--workspace`
# takes in the desktop shell, whose `embed-web` dependency compiles in the
# `dist/` check-frontend-build produces. `--no-deps` keeps third-party docs out
# of the run.
check-backend-doc: check-backend-build check-frontend-build
	cd backend && RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --document-private-items

# check_file_length: the recipe both file-length checks share. $(1) is a shell
# command that lists the files to check, $(2) the line limit and $(3) the
# space-separated paths exempted from it. A listed path that is gone from disk
# (a tracked file deleted in the working tree) is skipped.
define check_file_length
status=0; \
for file in $$($(1) | sort); do \
	case " $(3) " in *" $$file "*) continue ;; esac; \
	[ -f "$$file" ] || continue; \
	lines=$$(wc -l < "$$file" | tr -d ' '); \
	if [ "$$lines" -gt $(2) ]; then \
		echo "$$file: $$lines lines (limit: $(2))"; \
		status=1; \
	fi; \
done; \
if [ $$status -ne 0 ]; then \
	echo "Split each file above into modules by responsibility."; \
fi; \
exit $$status
endef

## check-backend-file-length: fail, naming each offender, when a `*.rs` file under backend/crates/ is longer than 1000 lines (needs no build; part of `make check` and of CI's backend job)
# A file that long mixes responsibilities; split it by what the code does
# (docs/guides/development/README.md says how). A generated file that crosses
# the limit is exempted by its path in BACKEND_FILE_LENGTH_EXCLUDE; none does
# today.
BACKEND_FILE_MAX_LINES := 1000
BACKEND_FILE_LENGTH_EXCLUDE :=
check-backend-file-length:
	@$(call check_file_length,find backend/crates -name '*.rs' -type f,$(BACKEND_FILE_MAX_LINES),$(BACKEND_FILE_LENGTH_EXCLUDE))

## check-frontend-file-length: fail, naming each offender, when a tracked `*.ts` / `*.tsx` file under frontend/ is longer than 1000 lines (needs no build; part of `make check` and of CI's frontend job)
# A file that long mixes responsibilities; split it by what the code does
# (docs/guides/development/README.md says how). A generated file that crosses
# the limit is exempted by its path in FRONTEND_FILE_LENGTH_EXCLUDE; none does
# today.
FRONTEND_FILE_MAX_LINES := 1000
FRONTEND_FILE_LENGTH_EXCLUDE :=
check-frontend-file-length:
	@$(call check_file_length,git ls-files 'frontend/*.ts' 'frontend/*.tsx',$(FRONTEND_FILE_MAX_LINES),$(FRONTEND_FILE_LENGTH_EXCLUDE))

# `gen-check` runs export-ts through `cargo run`, which reuses this build.
check-gen: check-backend-build
	$(MAKE) gen-check

check-frontend-build:
	cd frontend && pnpm -r build

check-frontend-typecheck: check-frontend-build
	cd frontend && pnpm -r typecheck

check-frontend-test: check-frontend-build
	cd frontend && pnpm -r test

check-frontend-lint: check-frontend-build
	cd frontend && pnpm -r lint

check-e2e: check-frontend-build
	$(MAKE) e2e

check-e2e-fake: check-backend-build check-frontend-build
	$(MAKE) e2e-fake

# Builds and tests delta-server with `embed-web` against the `dist/`
# check-frontend-build just produced, so the compile-time include, the static
# routes and the tests that only exist with the feature on (such as the one
# checking the built page's inline scripts against its CSP hashes) are proven
# against a real build on every gate. Debug is enough for that.
check-embedded: check-backend-build check-frontend-build
	cd backend && cargo build -p delta-server --features embed-web && cargo test -p delta-server --features embed-web

# The desktop shell is outside the workspace's default members, so only this
# step builds, tests and lints it. It embeds the same `dist/` through
# delta-server's `embed-web`. Debug is enough. It builds tauri.conf.json as is
# (TAURI_CONFIG unset), so it checks the installed app's configuration.
check-desktop-build: check-backend-build check-frontend-build
	cd backend && unset TAURI_CONFIG && cargo build -p delta-desktop && cargo test -p delta-desktop && cargo clippy -p delta-desktop --all-targets -- -D warnings

## e2e: run the headless Playwright suite (one-time browser install: `scripts/setup-system.sh` on Debian/Ubuntu, else `pnpm --filter @delta/web exec playwright install --with-deps chromium`)
# Pin a dedicated mock-server port so the suite never collides with a dev server
# on the default 5173 (and never adopts a live, real-backend one — see
# playwright.config.ts reuseExistingServer).
.PHONY: e2e
e2e:
	cd frontend && E2E_PORT=5199 pnpm --filter @delta/web e2e

## e2e-fake: run the fake-mode Playwright suite — real backend + tmux with the scripted fake-claude / fake-codex binaries (requires tmux)
.PHONY: e2e-fake
e2e-fake:
	scripts/e2e-fake.sh

## e2e-real-claude: run the real-claude canary suite — contract monitoring against the real `claude` CLI (local only; consumes Claude quota; never in CI)
.PHONY: e2e-real-claude
e2e-real-claude:
	scripts/e2e-real-claude.sh

## e2e-real-gate: run e2e-real-claude and e2e-real-codex, each only if that CLI's version changed AND ≥24h since its own last attempt — for a periodic driver (see docs/guides/development/canary.md)
.PHONY: e2e-real-gate
e2e-real-gate:
	scripts/e2e-real-gate.sh

## e2e-real-gate-test: exercise the canary gate's decision paths with stub CLIs and a stub suite (no quota, no network; part of `make check`)
.PHONY: e2e-real-gate-test
e2e-real-gate-test:
	bash scripts/tests/e2e-real-gate.test.sh

## sweep-test-residue-test: exercise the test-residue sweep against a planted temp tree with a stub tmux (never the host's sockets; part of `make check`)
.PHONY: sweep-test-residue-test
sweep-test-residue-test:
	bash scripts/tests/sweep-test-residue.test.sh

## setup-system-test: exercise the Debian/Ubuntu system setup script (scripts/setup-system.sh) with stub apt-get, sudo and npx in a throwaway tree (installs nothing; part of `make check`)
.PHONY: setup-system-test
setup-system-test:
	bash scripts/tests/setup-system.test.sh

## desktop-preflight-test: exercise the desktop pre-flight check (scripts/desktop-preflight.sh) with stub cargo, pkg-config and uname (never the host's Tauri CLI or libraries; part of `make check`)
.PHONY: desktop-preflight-test
desktop-preflight-test:
	bash scripts/tests/desktop-preflight.test.sh

## set-workspace-version-test: exercise the release PR's version writer (scripts/set-workspace-version.sh) against throwaway cargo workspaces (needs cargo and jq, no network; part of `make check` and of CI's backend job)
.PHONY: set-workspace-version-test
set-workspace-version-test:
	bash scripts/tests/set-workspace-version.test.sh

## e2e-real-codex: run the real-codex canaries against the real `codex app-server` — one safe turn end-to-end + the thread-metadata wire fields + the worktree sandbox git grant + schema drift detection (local only; only the turn consumes Codex quota; never in CI). DELTA_CODEX_BIN overrides the binary.
.PHONY: e2e-real-codex
e2e-real-codex:
	cd backend && cargo test -p codex-agent --test real_codex_canary -- --ignored --test-threads=1 --nocapture
