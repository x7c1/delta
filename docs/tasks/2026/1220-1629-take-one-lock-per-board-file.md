---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check'
assignee: null
branch: task/1220-1629-take-one-lock-per-board-file
created_at: 2026-12-20T07:29:55Z
updated_at: 2026-12-20T08:03:29Z
---

# fix(board): take one lock per board file on case-insensitive file systems

## Overview

Every change to a board file holds that file's lock from the read to the
write (`BoardLocks` in
`backend/crates/apps/delta-server/src/board_api/board_locks.rs`, taken in
`board_change.rs` and `create_board.rs`), so that an agent and the person
changing one board at once lose neither change. The lock's key is the
request's path joined to the canonical working directory, with no further
normalisation. On a case-insensitive file system (macOS's default APFS, and
Windows), `Plan.board.json` and `plan.board.json` — or `Docs/plan.board.json`
and `docs/plan.board.json` — name the same file but get two locks, so two
changes made through the two spellings at once can each read the old board
and one of them is lost.

Key the lock by a form of the path that is the same for every spelling of
one file:

- The directory part is identified by the directory itself rather than its
  spelling — for example by canonicalising the parent directory (which
  exists by the time a lock is taken; `create_board` refuses a missing
  parent) and, if canonicalisation keeps the request's case on the platform,
  by its device and inode (`std::os::unix::fs::MetadataExt`; on non-Unix use
  the canonical path).
- The file name is compared case-insensitively (Unicode lowercase). On a
  case-sensitive file system this makes `A.board.json` and `a.board.json`
  share a lock, which only serialises their changes and loses nothing.
- If identifying the directory fails (it vanished between the request and
  the lock), fall back to the current key rather than failing the request;
  the read or write that follows reports the error as now.

Keep the key computation in one place (a function or a key type in
`board_locks.rs`), used by both callers, with blocking file-system calls
kept off the async runtime as the surrounding code does (`run_blocking`).

Guard: two different boards keep separate locks (a change of one never
waits for another unless their names differ only in case), and the lock is
still held across the whole read, apply and write.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A test holds the lock of `<dir>/Plan.board.json` and shows that the
  lock of `<dir>/plan.board.json` waits for it, in a real temporary
  directory
- [x] A test holds the lock of a board reached through a directory spelled
  one way and shows the lock of the same file reached through a symbolic
  link to that directory (or another spelling that names the same directory)
  waits for it
- [x] A test shows that the locks of two different boards in one directory
  do not wait for each other
- [x] `make check` passes
