---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: [rust-module-structure, completeness, clarity]
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check && grep -rq "WEBKIT_SKIA_GPU_PAINTING_THREADS" backend/crates/apps/delta-desktop/src/'
assignee: null
branch: task/1225-0305-avoid-webkit-gpu-worker-crash-on-linux
created_at: 2026-12-24T18:03:40Z
updated_at: 2026-12-24T18:42:45Z
---

# fix(desktop): avoid the WebKitGTK GPU painting thread crash on Linux

## Overview

On Ubuntu, the desktop app's WebKitGTK web process (`WebKitWebProcess`)
often crashes with SIGSEGV, mostly when Delta quits, and the desktop shows a
crash notification each time. The crash is in WebKitGTK's GPU painting worker
thread (`SkiaGPUWorker`), inside the NVIDIA driver's
`libnvidia-eglcore.so.595.99.02`, during teardown. Delta itself does not
crash. Other WebKitGTK apps report the same crash in the same library on exit
(https://github.com/CyberTimon/RapidRAW/issues/1699), and setting
`WEBKIT_SKIA_GPU_PAINTING_THREADS=0` stopped it for another one
(https://github.com/dgruhin-hrizn/dashledge/pull/317).

`WEBKIT_SKIA_GPU_PAINTING_THREADS` sets how many dedicated threads WebKitGTK
uses for GPU painting. With `0` it creates none and paints on the page's main
thread, so the crashing thread no longer exists. It was tried on one machine
with an NVIDIA GPU: without the variable, a crash followed 14 of 27 launches;
with it, none followed 11 launches, and scrolling long conversations and
working on boards did not feel slower (speed was not measured).

Make the Linux desktop app set it at start-up:

- In `backend/crates/apps/delta-desktop/src/main.rs`, at the start of
  `main`, next to `config::Secrets::take_from_env()` and
  `activation_token::take_from_env()` (Linux only), set
  `WEBKIT_SKIA_GPU_PAINTING_THREADS=0` in the process environment. It must
  run while the process has a single thread, before Tauri, logging or the
  runtime start threads, as the comment there explains for the other two.
  Keep it after the `board` sub-command's early exit, so the board command
  is unaffected.
- When the user already has the variable set, keep their value. Decide
  whether an empty value counts as set, and document the choice.
- Do not branch on the GPU vendor. Only one NVIDIA machine was tested; say so
  in the PR description.
- Keep the decision of the value in a small pure function (e.g. given the
  current value, return what to set or nothing) in its own Linux module
  (similar to `activation_token.rs`), with unit tests: unset → set to `0`;
  already set (e.g. `1`) → left as is. Wire it from `main`.
- Write a module comment that names the crash being avoided (the thread, the
  driver library, that it happens on quit), what `0` trades off (painting
  moves onto the web process's main thread), and when the workaround can be
  removed (once the NVIDIA driver or WebKitGTK fixes the crash).
- Commands Delta starts (tmux and the agent sessions in it, `git`, `gh`,
  the system opener that opens files and links with the default app) inherit
  the process environment, so they would inherit this variable, and could
  change how another WebKitGTK app the user starts from them behaves.
  Investigate whether it can be kept out of them without a large change (the
  web process is spawned by WebKitGTK and must still inherit it). If it can be
  done cleanly, do it, with tests. If it would be a large change, leave them
  inheriting it and say so in the PR description and the module comment.
- Update the docs that describe the desktop app's environment handling if any
  mention what `main` takes from or sets in the environment (for example the
  start-up notes in the `main.rs` module comment, and
  `docs/guides/development/` if relevant).
- The running web process on a real NVIDIA desktop cannot be inspected here.
  If it could not be observed (no `SkiaGPUWorker` with the default, the
  user's value kept with `WEBKIT_SKIA_GPU_PAINTING_THREADS=1`), say so in the
  PR description.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] On Linux the desktop app sets `WEBKIT_SKIA_GPU_PAINTING_THREADS=0` at
      start-up, before any thread starts, unless the user already set it
- [x] Unit tests cover the value decision (unset → `0`, set → unchanged)
- [x] Code comments name the crash, the trade-off, and when to remove it
- [x] Whether the commands Delta starts inherit the variable is decided and
      either implemented with tests or documented in the comment
- [x] `make check` passes
