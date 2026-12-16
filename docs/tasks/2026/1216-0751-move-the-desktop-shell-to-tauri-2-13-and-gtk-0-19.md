---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check && (cd backend && cargo deny check advisories bans sources)"
assignee: null
branch: task/1216-0751-move-the-desktop-shell-to-tauri-2-13-and-gtk-0-19
created_at: 2026-12-16T07:51:39Z
updated_at: 2026-12-16T08:04:28Z
---

# build(deps): move the desktop shell to tauri 2.13 and the gtk 0.19 stack

## Overview

tauri 2.12 runs its Linux webview on the gtk-rs 0.18 stack (gtk, gdk and
webkit2gtk 2.0), which needs glib 0.18. glib 0.18 carries RUSTSEC-2024-0429
(`VariantStrIter` unsoundness, fixed in glib 0.20), and its `glib-macros`
pulls in the unmaintained `proc-macro-error` (RUSTSEC-2024-0370). Both are
ignored in `backend/deny.toml` only because tauri pinned the old stack.

tauri 2.13 moves to gtk 0.19 and webkit2gtk 3, on glib 0.22. Take it, and
drop the two exemptions:

- In `backend/crates/apps/delta-desktop/Cargo.toml`, move the GTK crates the
  shell uses directly to the versions tauri 2.13 builds on: `gtk` 0.19,
  `gdkx11` 0.19, `gdkwayland-sys` 0.19, `glib` 0.22, and `webkit2gtk` 3
  (keep the `v2_28` feature). Pin `webkit2gtk` to the exact version `wry`
  resolves to, as the current `=2.0.2` pin does, so no second copy is built.
  Keep the comments above these entries true.
- Update `tauri`, `tauri-build`, `tauri-plugin-dialog`,
  `tauri-plugin-window-state` and `tauri-plugin-single-instance` in the
  lockfile to their newest 2.x releases (tauri 2.13.1, wry 0.58, tao 0.38).
  Move no crate outside what these updates require.
- The lockfile must hold one version each of `glib`, `gtk`, `gdk` and
  `webkit2gtk`, and no `proc-macro-error`.
- Fix any compile errors or warnings in the code that calls GTK, GDK, GLib or
  WebKitGTK directly (`src/ime_preedit.rs`, `src/activation_token.rs`,
  `src/window_size/follow_resizes.rs`, `set_window_app_id` in `src/main.rs`,
  and the Ctrl-Q handling), keeping their behaviour unchanged. A trial
  resolution compiled `delta-desktop` with no errors, so expect little here.
- In `backend/deny.toml`, remove the RUSTSEC-2024-0429 and RUSTSEC-2024-0370
  entries. In the three zbus entries (RUSTSEC-2026-0370/0371/0372), name the
  `tauri-plugin-single-instance` version the lockfile now holds; they stay,
  since it still depends on zbus 5.
- Update any developer documentation that names the gtk 0.18 stack or the
  `=2.0.2` pin.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `make check` passes.
- [x] `cargo deny check advisories bans sources` passes in `backend/` with RUSTSEC-2024-0429 and RUSTSEC-2024-0370 no longer in `deny.toml`.
- [x] `backend/Cargo.lock` has `tauri` 2.13.x, exactly one version each of `glib` (0.22.x), `gtk` (0.19.x), `gdk` and `webkit2gtk` (3.x), and no `proc-macro-error`.
- [x] `cargo clippy -p delta-desktop --all-targets -- -D warnings` passes in `backend/` on Linux.

### Before merge (verified outside the check command)

- [ ] On Linux X11, a `.deb` of this branch installed with `sudo apt install` shows IME preedit text in the terminal while composing, focuses the running window on a second launch, and follows window resizes (needs a person: the password and the IME).
- [ ] On Linux Wayland, the same three behaviours hold (needs a person).
