---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check && ! grep -rqn 'build-assets-car\\|icon-composer/Assets.car' --exclude-dir=node_modules --exclude-dir=target --exclude-dir=tasks . && grep -q 'icons/icon.icon' backend/crates/apps/delta-desktop/tauri.macos.conf.json && grep -q 'icons/128x128@2x.png' backend/crates/apps/delta-desktop/tauri.macos.conf.json"
assignee: null
branch: task/1202-0848-let-the-tauri-cli-compile-the-icon-composer-icon
created_at: 2026-12-01T23:45:06Z
updated_at: 2026-12-02T01:23:40Z
---

# build: let the Tauri CLI compile the Icon Composer icon and drop the prebuilt Assets.car

## Overview

The macOS bundle carries an `Assets.car` compiled from
`backend/crates/apps/delta-desktop/icons/icon.icon`, so that macOS 26 draws
the app icon as designed instead of blurring it. Because the Tauri CLI's
`actool` call failed under tauri-action on CI (tauri-apps/tauri#15315 and
#16386), `scripts/build-assets-car.sh` prebuilds it and
`tauri.macos.conf.json` lists the result in `bundle.icon`.

Both issues are closed: tauri-apps/tauri#16564 ("fix(bundler): run actool with
a null stdin") was released in tauri-bundler 2.10.6 / tauri-cli 2.12.6. Drop
the workaround, following the removal list at the top of
`scripts/build-assets-car.sh`, with one difference noted below:

- Delete `scripts/build-assets-car.sh`, its call and comment in the Makefile's
  `desktop-build` target, and its path filter and "Build the app's Assets.car"
  step in `.github/workflows/bundle.yml`.
- Have the Tauri CLI compile `icons/icon.icon` for the macOS bundle.
  **Do not delete `tauri.macos.conf.json`** as the script's list says: since
  that list was written, `icons/128x128@2x.png` was removed from `bundle.icon`
  in `tauri.conf.json` for Linux (a 256px file placed as hicolor `256x256@2`
  blurred the icon on GNOME at 1.25 scale), while macOS still lists it. Keep
  the macOS config, and in its `bundle.icon` replace
  `../../../target/icon-composer/Assets.car` with `icons/icon.icon`. Leave
  `tauri.conf.json` and the Linux config as they are.
- Make sure the CLI that bundles on CI includes the fix: find out which Tauri
  CLI version tauri-action runs in `bundle.yml` (and which one
  `make desktop-build` uses locally) and, if it can be older than 2.12.6, pin
  or require at least 2.12.6 where the version is chosen. State what you found
  in the PR description.
- Keep the workflow's "Check the app's Icon Composer icon" step: it then checks
  the `Assets.car` and `CFBundleIconName` the CLI produced. Update its comment
  if it names the prebuilt file.
- Update the icon paragraph of `docs/guides/development/README.md` and the
  comment above `write_icon_composer` in `scripts/gen-icons.sh`, which name the
  removed script, and any other reference that `grep -rn 'build-assets-car\|icon-composer/Assets.car'`
  finds outside `docs/tasks/`.

The macOS bundle is built only on CI (`bundle (macos-aarch64)`), whose icon
check step verifies the result, so no on-device check is required.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `make check` passes.
- [x] `grep -rn 'build-assets-car\|icon-composer/Assets.car' --exclude-dir=node_modules --exclude-dir=target --exclude-dir=tasks .`
      finds nothing.
- [x] `backend/crates/apps/delta-desktop/tauri.macos.conf.json` lists
      `icons/icon.icon` in `bundle.icon` and still lists
      `icons/128x128@2x.png`; `tauri.conf.json`'s `bundle.icon` is unchanged.
