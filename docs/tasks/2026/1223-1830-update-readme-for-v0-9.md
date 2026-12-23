---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: '! grep -q "browser tool" README.md && grep -qF "A local app for driving AI coding agent sessions." README.md && grep -qF "**Boards**" README.md && grep -qF "GPL-3.0-only" README.md && grep -qF "](LICENSE)" README.md && grep -q "About" README.md && test -z "$(grep -oE "\]\([^)]+\)" README.md | sed -E "s/^\]\(//; s/\)$//; s/#.*//" | grep -vE "^(https?:|mailto:|$)" | while read -r p; do test -e "$p" || echo "$p"; done)"'
assignee: null
branch: task/1223-1830-update-readme-for-v0-9
created_at: 2026-12-23T18:20:02Z
updated_at: 2026-12-23T18:22:24Z
---

# docs: update the README for the desktop app and boards

## Overview

The README's first line still calls Delta "A local browser tool", but Delta
is shipped as a desktop app and also runs in a browser. Its feature list does
not mention boards, and it says nothing about the licence.

Make these changes to `README.md`:

- Replace the first sentence with exactly
  `A local app for driving AI coding agent sessions.` — "app" covers both the
  desktop app and the browser.
- Add boards to the feature list, starting from this wording:
  `**Boards** — draw diagrams together with the agent, and discuss them in comments on each box and arrow.`
  Also say that, for now, only Claude sessions can draw boards (Codex
  sessions do not have the `delta-board` command; see
  `docs/guides/boards.md`). Keep the wording consistent with
  `docs/guides/boards.md`.
- Add a "License" section at the end: Delta is licensed under GPL-3.0-only,
  linking to `LICENSE`; the licences of the third-party software bundled in
  the app are shown in the app under Settings → About.

Leave the "Getting started" section's instructions for getting the desktop
app and running from source as they are.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `README.md` no longer contains "browser tool" and begins its
      description with "A local app for driving AI coding agent sessions."
- [x] The feature list has a **Boards** entry.
- [x] A License section names GPL-3.0-only, links to `LICENSE`, and points
      to Settings → About for the bundled third-party licences.
- [x] Every relative link in `README.md` points to a file or directory that
      exists in the repository.
