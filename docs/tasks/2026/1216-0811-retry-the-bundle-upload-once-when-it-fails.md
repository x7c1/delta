---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check-workflow-pins check-workflow-pins-test && grep -q 'name: Upload the bundles (retry)' .github/workflows/bundle.yml"
assignee: null
branch: task/1216-0811-retry-the-bundle-upload-once-when-it-fails
created_at: 2026-12-16T08:11:50Z
updated_at: 2026-12-16T08:14:30Z
---

# ci(bundle): retry the bundle upload once when it fails

## Overview

The `bundle` workflow's last step, `Upload the bundles`
(`.github/workflows/bundle.yml`), sends each platform's built bundles to the
artifact store with `actions/upload-artifact`. That call can fail on the
artifact service's side even though the bundles built fine, for example with
`Failed to CreateArtifact: Unable to make request: ETIMEDOUT`. The job then
fails, and the pull request is held on a red check that says nothing about
the change.

Retry the upload once, in the same way the workflow already retries the macOS
build (`Build the bundles` / `Build the bundles (retry on macOS)`):

- Give `Upload the bundles` an `id` and `continue-on-error: true`.
- Add a step named `Upload the bundles (retry)` right after it, run only when
  the first upload's outcome is `failure`, using the same pinned
  `actions/upload-artifact` reference and the same `name`, `path` and
  `if-no-files-found` inputs, plus `overwrite: true`, so a partly created
  artifact of the same name from the first attempt does not make the retry
  fail.
- A real failure (for example, no files to upload) fails the retry too, so the
  job still fails on it.
- Add a short comment above the pair saying why the upload is retried, in the
  style of the comment above the build retry.

Change only the upload in `bundle.yml`. Leave the other `upload-artifact`
steps (`ci.yml`, `release.yml`) as they are.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `make check-workflow-pins` and `make check-workflow-pins-test` pass, so the new step's `uses:` is pinned to a full commit SHA with its version comment.
- [x] `.github/workflows/bundle.yml` has a step named `Upload the bundles (retry)`.
