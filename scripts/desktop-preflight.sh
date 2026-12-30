#!/usr/bin/env bash
#
# desktop-preflight.sh — check, before `make desktop-build` spends minutes on
# the web app and the licence list, that the tools its last step needs are
# there: the Tauri CLI (`cargo tauri`) everywhere, and on Linux the WebKitGTK
# development files (`webkit2gtk-4.1`, found through pkg-config) the shell
# links against. Each missing one is named with the way to get it, and the
# script exits non-zero; when both are present it prints nothing.
#
# Usage: scripts/desktop-preflight.sh     (run by `make desktop-build`)
#
# Tested by scripts/tests/desktop-preflight.test.sh against stub `cargo`,
# `pkg-config` and `uname` on PATH.

set -euo pipefail

missing=0

report() {
  printf '\033[1;31m[desktop-preflight]\033[0m %s\n' "$*" >&2
  missing=1
}

if ! cargo tauri --version >/dev/null 2>&1; then
  report "cargo tauri not found (one-time: cargo install tauri-cli --version '^2.12.6' --locked)"
fi

if [ "$(uname -s)" = Linux ]; then
  if ! command -v pkg-config >/dev/null 2>&1; then
    report "pkg-config not found, so webkit2gtk-4.1 cannot be looked for (Debian/Ubuntu: scripts/setup-system.sh installs the desktop shell's libraries)"
  elif ! pkg-config --exists webkit2gtk-4.1; then
    report "webkit2gtk-4.1 not found by pkg-config (Debian/Ubuntu: scripts/setup-system.sh installs the desktop shell's libraries)"
  fi
fi

exit "$missing"
