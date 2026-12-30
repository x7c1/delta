#!/usr/bin/env bash
#
# Tests for scripts/check-workflow-pins.sh — the check that every reusable
# workflow called from another repository is pinned to a commit SHA.
#
# Usage: bash scripts/tests/check-workflow-pins.test.sh
#
# Each case writes a throwaway workflows directory under `mktemp -d` and runs
# the checker against it (its only argument), so the verdicts do not depend on
# the state of the repository's own workflows. Needs only bash and coreutils.
#
# The script exits non-zero on the first failed assertion.

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CHECK="$(cd "$SCRIPT_DIR/.." && pwd)/check-workflow-pins.sh"

[ -x "$CHECK" ] || {
  printf 'FAIL - check-workflow-pins script is not executable: %s\n' "$CHECK" >&2
  exit 1
}

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/delta-workflow-pins-test.XXXXXX")"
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

SHA=11d5960a326750d5838078e36cf38b85af677262

# Writes a fresh workflows directory named $1 and prints its path; the
# workflow body comes from stdin.
workflows() {
  local dir="$WORK_DIR/$1"
  mkdir -p "$dir"
  cat >"$dir/ci.yml"
  printf '%s\n' "$dir"
}

OUT=""
STATUS=0
run_check() {
  STATUS=0
  OUT="$("$CHECK" "$@" 2>&1)" || STATUS=$?
}

# --- A tag reference fails, naming the file, the line and the reference. -------

dir="$(workflows tag <<'YAML'
name: CI
on: push
jobs:
  plan:
    uses: x7c1/colophon/.github/workflows/release-plan.yml@v0.5.0
  publish:
    needs: plan
    uses: x7c1/colophon/.github/workflows/release-publish.yml@main
YAML
)"
run_check "$dir"
assert_eq "a workflow with tag references fails" 1 "$STATUS"
assert_contains "the tag reference is named with its line" "$OUT" \
  "$dir/ci.yml:5: x7c1/colophon/.github/workflows/release-plan.yml@v0.5.0 is not pinned to a full commit SHA"
assert_contains "the branch reference is named with its line" "$OUT" \
  "$dir/ci.yml:8: x7c1/colophon/.github/workflows/release-publish.yml@main is not pinned to a full commit SHA"

# --- SHA references pass; actions and local reusable workflows are exempt. ---

dir="$(workflows sha <<YAML
name: CI
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7.0.1
  plan:
    uses: x7c1/colophon/.github/workflows/release-plan.yml@${SHA} # v0.5.0
  publish:
    uses: "x7c1/colophon/.github/workflows/release-publish.yml@${SHA}" # v0.5.0
  bundle:
    uses: ./.github/workflows/bundle.yml
YAML
)"
run_check "$dir"
assert_eq "a workflow pinning every reusable workflow to a SHA passes" 0 "$STATUS"
assert_contains "the pass counts the pinned references, not the action or the local one" "$OUT" \
  "2 reusable workflow reference(s)"

# --- A SHA without its version comment fails. -------------------------------

dir="$(workflows no-comment <<YAML
jobs:
  plan:
    uses: x7c1/colophon/.github/workflows/release-plan.yml@${SHA}
YAML
)"
run_check "$dir"
assert_eq "a SHA without a version comment fails" 1 "$STATUS"
assert_contains "the reference lacking the comment is named" "$OUT" \
  "$dir/ci.yml:3: x7c1/colophon/.github/workflows/release-plan.yml@${SHA} carries no '# <version>' comment"

# --- A short SHA is not a pin. ------------------------------------------------

dir="$(workflows short <<'YAML'
jobs:
  plan:
    uses: x7c1/colophon/.github/workflows/release-plan.yml@11d5960 # v0.5.0
YAML
)"
run_check "$dir"
assert_eq "an abbreviated SHA fails" 1 "$STATUS"
assert_lacks "an abbreviated SHA is not reported as missing its comment" "$OUT" \
  "carries no"

# --- Usage errors. ----------------------------------------------------------

run_check "$WORK_DIR/does-not-exist"
assert_eq "a missing directory is a usage error" 2 "$STATUS"
assert_contains "the missing directory is named" "$OUT" "no such directory"

printf 'all check-workflow-pins tests passed\n'
