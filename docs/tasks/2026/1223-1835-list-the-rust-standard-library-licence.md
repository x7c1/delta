---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-frontend-file-length check-frontend-typecheck check-frontend-test check-frontend-lint && make licenses-check && jq -e "[.packages[] | select(.name == \"Rust standard library\")] | length == 1" frontend/packages/apps/web/dist/third-party-licenses.json'
assignee: null
branch: task/1223-1835-list-the-rust-standard-library-licence
created_at: 2026-12-23T18:23:37Z
updated_at: 2026-12-23T18:58:00Z
---

# feat(licenses): list the Rust standard library in Settings → About

## Overview

The Rust standard library is compiled into every binary Delta ships, but the
third-party licence list shown under Settings → About does not include it:
`cargo-about` reports only the crates in the dependency graph.

The Rust toolchain carries the notice for the standard library and the
crates it vendors, as `share/doc/rust/COPYRIGHT-library.html` under the
sysroot (`rustc --print sysroot`). It belongs to the `rustc` component,
which every rustup profile installs, so it is present wherever the
repository's `rust-toolchain.toml` toolchain is installed (locally, in CI
and in the bundle workflow, on Linux and macOS alike). With 1.100.1 on
x86_64 Linux the file is about 1.5 MB of HTML.

Add it to the list in `frontend/packages/apps/web/licenses/collect.ts`,
alongside the npm packages and `cargo-about`'s crates:

- Read the notice of the toolchain in use at build time (resolve the sysroot
  with `rustc --print sysroot`, run from the repository so
  `rust-toolchain.toml` applies) and add one entry named
  `Rust standard library` whose version is the rustc version
  (`rustc --version`, e.g. `1.100.1`).
- Do not commit the notice file to the repository: it would go stale when the
  toolchain is raised.
- Convert the HTML to readable plain text before putting it in the list;
  never insert the HTML into the page. Keep the text of the notice (headings,
  paragraphs, list items, the licence texts it embeds, link targets where the
  link text alone would lose information) and drop tags, scripts and styles;
  decode HTML entities. Put the conversion in a module of its own with unit
  tests, in the style of the other helpers in `licenses/`.
- When the notice cannot be found (no `rustc`, or no file under the
  sysroot), handle it the way a missing `cargo-about` is handled: with
  `DELTA_BUILD_ORIGIN=release` the collection fails, naming what is missing;
  otherwise it prints a warning, leaves the entry out and marks the list
  incomplete, which About already tells the user.
- Check that adding the text does not break the About view (it renders large
  licence texts already, such as the GPL) and keep the list's size in mind:
  the list is compiled into the server. If the size is a real problem, say
  so in the report rather than truncating the notice.
- Update the "Third-party licences" section of
  `docs/guides/development/README.md` to say where the standard library's
  entry comes from and what happens when the notice is missing.

Out of scope: changing the GitHub workflows. The notice ships with the
`rustc` component, so no workflow needs another component.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `make licenses-check` (a release-strict collection) succeeds and the
      list holds exactly one `Rust standard library` entry (jq gate in
      `check_command`).
- [x] Unit tests show that the HTML-to-text conversion drops tags, scripts
      and styles, decodes entities, and keeps paragraph and list structure as
      line breaks, and that its output has no HTML tags.
- [x] Unit tests show that a missing notice fails a release (strict)
      collection and, otherwise, leaves the entry out and marks the list
      incomplete.
- [x] The entry's text contains no absolute path of the build machine (a
      unit test or an assertion in the collection covers it).
- [x] The frontend file-length, typecheck, test and lint checks pass.
