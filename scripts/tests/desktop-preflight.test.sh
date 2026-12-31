#!/usr/bin/env bash
#
# Tests for scripts/desktop-preflight.sh — the check `make desktop-build` runs
# before building anything, for the Tauri CLI and (on Linux) webkit2gtk-4.1 and
# whether a program cargo links starts.
#
# Usage: bash scripts/tests/desktop-preflight.test.sh
#
# Each case runs the script with PATH holding only stubs: `cargo`, which
# answers `cargo tauri --version` when STUB_TAURI=1 and fails `cargo run` as a
# program without its libraries does when STUB_STARTS=0; `pkg-config`, which finds
# webkit2gtk-4.1 when STUB_WEBKIT=1; and `uname`, which names STUB_OS. The
# stubs record their arguments. The host's own cargo, Tauri CLI, compiler and
# libraries never matter. Needs only bash, mktemp and rm.
#
# The script exits non-zero on the first failed assertion.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
PREFLIGHT="$REPO_ROOT/scripts/desktop-preflight.sh"

[ -x "$PREFLIGHT" ] || {
  printf 'FAIL - desktop pre-flight script is not executable: %s\n' "$PREFLIGHT" >&2
  exit 1
}

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/delta-desktop-preflight-test.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT

pass() { printf 'ok   - %s\n' "$1"; }

fail() {
  printf 'FAIL - %s\n' "$1" >&2
  [ $# -gt 1 ] && printf '%s\n' "$2" >&2
  exit 1
}

assert_eq() {
  if [ "$2" = "$3" ]; then
    pass "$1"
  else
    fail "$1" "  expected: $(printf '%q' "$2")
  actual:   $(printf '%q' "$3")"
  fi
}

assert_contains() {
  case "$2" in
    *"$3"*) pass "$1" ;;
    *) fail "$1" "  expected to find $(printf '%q' "$3") in:
$2" ;;
  esac
}

assert_lacks() {
  case "$2" in
    *"$3"*) fail "$1" "  expected NOT to find $(printf '%q' "$3") in:
$2" ;;
    *) pass "$1" ;;
  esac
}

INSTALL_TAURI="cargo install tauri-cli --version '^2.12.6' --locked"
SETUP_HINT="scripts/setup-system.sh"

# Builds a case directory named $1 with a bin/ of stubs; further arguments
# name stubs to leave out. Prints the case directory.
make_case() {
  local dir="$WORK_DIR/$1" omit
  shift
  mkdir -p "$dir/bin"
  : >"$dir/calls"
  cat >"$dir/bin/cargo" <<EOF
#!$BASH
printf 'cargo %s\n' "\$*" >>"$dir/calls"
[ "\$1" = tauri ] && [ "\${STUB_TAURI:-0}" = 1 ] && { printf 'tauri-cli 2.12.6\n'; exit 0; }
if [ "\$1" = run ]; then
  [ "\${STUB_STARTS:-1}" = 1 ] && exit 0
  printf 'link-check: error while loading shared libraries: libstub.so.0\n' >&2
  exit 127
fi
printf 'error: no such command: \`%s\`\n' "\$1" >&2
exit 101
EOF
  cat >"$dir/bin/pkg-config" <<EOF
#!$BASH
printf 'pkg-config %s\n' "\$*" >>"$dir/calls"
[ "\${STUB_WEBKIT:-0}" = 1 ]
EOF
  cat >"$dir/bin/uname" <<EOF
#!$BASH
printf '%s\n' "\${STUB_OS:-Linux}"
EOF
  chmod +x "$dir/bin/cargo" "$dir/bin/pkg-config" "$dir/bin/uname"
  ln -s "$(command -v mktemp)" "$(command -v rm)" "$dir/bin/"
  for omit in "$@"; do
    rm "$dir/bin/$omit"
  done
  printf '%s\n' "$dir"
}

OUT=""
STATUS=0
# Runs the script with PATH holding only the case's stubs; the remaining
# arguments are VAR=value settings for the stubs. Captures stdout and stderr
# in OUT and the exit status in STATUS.
run_case() {
  local dir="$1"
  shift
  mkdir -p "$dir/tmp"
  OUT="$(env -i PATH="$dir/bin" TMPDIR="$dir/tmp" "$@" "$BASH" "$PREFLIGHT" 2>&1)"
  STATUS=$?
}

# --- Both present on Linux: passes silently ----------------------------------
dir="$(make_case linux-ok)"
run_case "$dir" STUB_OS=Linux STUB_TAURI=1 STUB_WEBKIT=1
assert_eq "linux, both present: exits 0" "0" "$STATUS"
assert_eq "linux, both present: prints nothing" "" "$OUT"
assert_contains "linux, both present: asks cargo for the Tauri CLI" "$(cat "$dir/calls")" "cargo tauri --version"
assert_contains "linux, both present: asks pkg-config for webkit2gtk-4.1" "$(cat "$dir/calls")" "pkg-config --exists webkit2gtk-4.1"
assert_contains "linux, both present: runs a program cargo links" "$(cat "$dir/calls")" "cargo run"
assert_eq "linux, both present: leaves no temporary files" "" "$(ls -A "$dir/tmp")"

# --- What cargo links does not start: stops with the error and local.mk ------
dir="$(make_case does-not-start)"
run_case "$dir" STUB_OS=Linux STUB_TAURI=1 STUB_WEBKIT=1 STUB_STARTS=0
assert_eq "does not start: exits 1" "1" "$STATUS"
assert_contains "does not start: shows the program's error" "$OUT" "libstub.so.0"
assert_contains "does not start: points to local.mk" "$OUT" "local.mk"
assert_lacks "does not start: does not blame the Tauri CLI" "$OUT" "$INSTALL_TAURI"
assert_eq "does not start: leaves no temporary files" "" "$(ls -A "$dir/tmp")"

# --- Tauri CLI missing: stops with the install command -----------------------
dir="$(make_case no-tauri)"
run_case "$dir" STUB_OS=Linux STUB_TAURI=0 STUB_WEBKIT=1
assert_eq "no tauri: exits 1" "1" "$STATUS"
assert_contains "no tauri: names the install command" "$OUT" "$INSTALL_TAURI"
assert_lacks "no tauri: does not blame webkit2gtk" "$OUT" "$SETUP_HINT"

# --- No cargo at all: the same install command -------------------------------
dir="$(make_case no-cargo cargo)"
run_case "$dir" STUB_OS=Linux STUB_WEBKIT=1
assert_eq "no cargo: exits 1" "1" "$STATUS"
assert_contains "no cargo: names the install command" "$OUT" "$INSTALL_TAURI"

# --- webkit2gtk-4.1 missing on Linux: points to setup-system.sh --------------
dir="$(make_case no-webkit)"
run_case "$dir" STUB_OS=Linux STUB_TAURI=1 STUB_WEBKIT=0
assert_eq "no webkit: exits 1" "1" "$STATUS"
assert_contains "no webkit: names webkit2gtk-4.1" "$OUT" "webkit2gtk-4.1 not found"
assert_contains "no webkit: points to setup-system.sh" "$OUT" "$SETUP_HINT"
assert_lacks "no webkit: does not blame the Tauri CLI" "$OUT" "$INSTALL_TAURI"
assert_lacks "no webkit: links nothing" "$(cat "$dir/calls")" "cargo run"

# --- No pkg-config on Linux: cannot look, points to setup-system.sh ----------
dir="$(make_case no-pkg-config pkg-config)"
run_case "$dir" STUB_OS=Linux STUB_TAURI=1
assert_eq "no pkg-config: exits 1" "1" "$STATUS"
assert_contains "no pkg-config: says so" "$OUT" "pkg-config not found"
assert_contains "no pkg-config: points to setup-system.sh" "$OUT" "$SETUP_HINT"

# --- Both missing: both are reported in one run ------------------------------
dir="$(make_case both-missing)"
run_case "$dir" STUB_OS=Linux STUB_TAURI=0 STUB_WEBKIT=0
assert_eq "both missing: exits 1" "1" "$STATUS"
assert_contains "both missing: names the install command" "$OUT" "$INSTALL_TAURI"
assert_contains "both missing: points to setup-system.sh" "$OUT" "$SETUP_HINT"

# --- macOS: webkit2gtk is not looked for -------------------------------------
dir="$(make_case macos pkg-config)"
run_case "$dir" STUB_OS=Darwin STUB_TAURI=1
assert_eq "macos, tauri present: exits 0" "0" "$STATUS"
assert_eq "macos, tauri present: prints nothing" "" "$OUT"
assert_lacks "macos, tauri present: links nothing" "$(cat "$dir/calls")" "cargo run"

dir="$(make_case macos-no-tauri pkg-config)"
run_case "$dir" STUB_OS=Darwin STUB_TAURI=0
assert_eq "macos, no tauri: exits 1" "1" "$STATUS"
assert_contains "macos, no tauri: names the install command" "$OUT" "$INSTALL_TAURI"
assert_lacks "macos, no tauri: does not mention setup-system.sh" "$OUT" "$SETUP_HINT"

printf 'All desktop pre-flight tests passed.\n'
