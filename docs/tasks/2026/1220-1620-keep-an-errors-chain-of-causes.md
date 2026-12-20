---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check && ! grep -rqE "Store\(String\)" backend/crates/domain/delta-usecase/src/'
assignee: null
branch: task/1220-1620-keep-an-errors-chain-of-causes
created_at: 2026-12-20T07:20:12Z
updated_at: 2026-12-20T08:17:31Z
---

# fix(server): keep an error's chain of causes when a launch fails and when a store call fails

## Overview

Two places drop the causes of an error, so the log and the message a person
sees name only the outermost failure.

1. When a fresh launch fails, `roll_back_failed_launch` in
   `backend/crates/domain/delta-usecase/src/interactor/lifecycle/finish_launch.rs`
   logs the error with `error = %err` and hands `err.to_string()` to
   `cancel_unbound_launch` as the reason the `SpawnFailed` event carries.
   Both render the outermost error alone; whatever it wraps through
   `source()` is lost. The crate already has `with_causes`
   (`backend/crates/domain/delta-usecase/src/with_causes.rs`), which renders
   an error with its causes; use it for the log field and for the reason.
2. A SQLite failure becomes the usecase's error through
   `impl From<Error> for delta_usecase::Error` in
   `backend/crates/gateway/delta-sqlite/src/error.rs`, which turns it into
   `delta_usecase::Error::Store(value.to_string())`. The `rusqlite` error and
   whatever it wraps are flattened to one string, so `with_causes` and
   anything else that walks `source()` cannot reach them. Make `Store` carry
   the cause as a value (for example
   `Store(#[source] Box<dyn std::error::Error + Send + Sync>)` with a
   display text that does not repeat the cause, so `with_causes` renders it
   once — as the `Transcript` variant in
   `backend/crates/domain/delta-usecase/src/error.rs` does), and update the
   places that build `Error::Store` from a string (the usecase's fakes, other
   gateways) to pass an error value; a plain message can be wrapped in a
   small error type or `std::io::Error::other`.

Find every place that renders a usecase `Error` for a person or a log
through `to_string()` / `%err` where the error can now carry causes that
would be dropped — at least the HTTP error mapping in `delta-server` for
`Store` — and render it with `with_causes` there too, so the full chain
reaches the log and the answer that already shows the error's text.

Two places outside the error types also need changing once `Store` and
`BoardCredential` keep their causes as values:

- `backend/crates/domain/delta-usecase/src/interactor/lifecycle/cancel_launch.rs`
  logs a failed `mark_session_failed` (and a failed close) with
  `error = %err`, which would now print only "store error". Render them with
  `with_causes`, like every other log of a usecase error.
- `WriteFailure` in `backend/crates/apps/delta-server/src/board_credentials.rs`
  embeds its `io::Error` in its `Display` and also returns it from
  `source()`, so `with_causes` would print the I/O error twice once
  `BoardCredential` keeps the cause as its source. Its `Display` names its
  own level only (the path), as `with_causes.rs` asks of every error.

Guard: the HTTP status each error maps to does not change, and no message
that a person or the browser reads loses text it shows now (it may gain the
causes).

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test turns a SQLite gateway error that wraps a cause into
  `delta_usecase::Error` and asserts that `source()` reaches the wrapped
  `rusqlite` error and that `with_causes` renders the cause's text once
- [x] A test fails a fresh launch with an error that has a cause and
  asserts that the `SpawnFailed` event's reason contains both the error's
  text and its cause's text
- [x] `board_credentials.rs`'s test of a refused credentials directory
  asserts that `with_causes` of the error contains the I/O error's text
  exactly once
- [x] `delta_usecase::Error::Store` no longer holds a `String`
  (`! grep -rqE "Store\(String\)" backend/crates/domain/delta-usecase/src/`,
  appended to `check_command`)
- [x] `make check` passes
