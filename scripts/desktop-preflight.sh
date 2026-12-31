#!/usr/bin/env bash
#
# desktop-preflight.sh — check, before `make desktop-build` spends minutes on
# the web app and the licence list, that the tools its last step needs are
# there: the Tauri CLI (`cargo tauri`) everywhere, and on Linux the WebKitGTK
# development files (`webkit2gtk-4.1`, found through pkg-config) the shell
# links against. Each missing one is named with the way to get it, and the
# script exits non-zero.
#
# On Linux, when both are there, it also checks that what cargo links here
# starts: a compiler from another toolchain can link the app without an error
# and still give it a dynamic loader that does not find the system's libraries.
# The check looks at no path or toolchain name. It builds a program that calls
# WebKitGTK and runs it, so any toolchain whose programs start passes.
#
# When everything is in order the script prints nothing.
#
# Usage: scripts/desktop-preflight.sh     (run by `make desktop-build`)
#
# Tested by scripts/tests/desktop-preflight.test.sh against stub `cargo`,
# `pkg-config` and `uname` on PATH.

set -euo pipefail

REPO_ROOT="$(cd "${BASH_SOURCE[0]%/*}/.." && pwd)"

missing=0

report() {
  printf '\033[1;31m[desktop-preflight]\033[0m %s\n' "$*" >&2
  missing=1
}

# Builds a program that calls WebKitGTK and runs it, in the directory $1. Cargo
# does both from backend/, so the toolchain, the linker and the flags are the
# ones the app's build gets, whether they come from the environment or from a
# cargo configuration file. The program has no dependencies: nothing is
# downloaded.
run_linked_program() {
  local dir="$1" libdir
  libdir="$(pkg-config --variable=libdir webkit2gtk-4.1)" || return
  printf '%s\n' '[package]' 'name = "link-check"' 'version = "0.0.0"' 'edition = "2021"' \
    'build = "build.rs"' '[[bin]]' 'name = "link-check"' 'path = "main.rs"' '[workspace]' \
    >"$dir/Cargo.toml"
  printf '%s\n' 'fn main() {' \
    '    println!("cargo:rustc-link-search=native={}", std::env::var("LINK_CHECK_LIBDIR").unwrap());' \
    '}' >"$dir/build.rs"
  printf '%s\n' '#[link(name = "webkit2gtk-4.1")]' \
    'extern "C" { fn webkit_get_major_version() -> std::os::raw::c_uint; }' \
    'fn main() { assert!(unsafe { webkit_get_major_version() } > 0); }' >"$dir/main.rs"
  (cd "$REPO_ROOT/backend" &&
    LINK_CHECK_LIBDIR="$libdir" cargo run --quiet --manifest-path "$dir/Cargo.toml" --target-dir "$dir/target")
}

check_linked_program_starts() {
  local dir output status=0
  dir="$(mktemp -d "${TMPDIR:-/tmp}/delta-desktop-preflight.XXXXXX")"
  output="$(run_linked_program "$dir" 2>&1)" || status=$?
  rm -rf "$dir"
  [ "$status" -ne 0 ] || return 0
  report "a small WebKitGTK program built by cargo here does not link or start, so the desktop app would not either:
$output
Unless configured otherwise, cargo links with the first \`cc\` on PATH: $(command -v cc || echo 'none found').
If that is not the system's compiler, name the system's in local.mk (see \"Desktop shell\" in docs/guides/development/README.md)."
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

if [ "$(uname -s)" = Linux ] && [ "$missing" -eq 0 ]; then
  check_linked_program_starts
fi

exit "$missing"
