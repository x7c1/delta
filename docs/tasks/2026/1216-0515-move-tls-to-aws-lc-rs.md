---
status: completed
pipeline_phase: null
plan: null
base_ref: task/1216-0457-bump-serde-and-serde-json-for-audit
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: "make check && (cd backend && cargo deny check advisories bans sources)"
assignee: null
branch: task/1216-0515-move-tls-to-aws-lc-rs
created_at: 2026-12-16T05:15:15Z
updated_at: 2026-12-16T05:29:54Z
---

# fix(deps): move TLS to the aws-lc-rs provider and take the cargo minor and patch updates

## Overview

rustls 0.23.48 deprecates `rustls::crypto::ring::default_provider` because the
`ring` provider has no post-quantum key exchange. Delta builds with
`-D warnings`, so taking that rustls release breaks the build at the two places
that set up the provider:

- `backend/crates/apps/delta-update-helper/src/github/mod.rs`
- `backend/crates/gateway/release-feed/src/https_client.rs`

Move both clients to the `aws-lc-rs` provider instead of silencing the
deprecation:

- In `backend/Cargo.toml`, switch the workspace `rustls` features from `ring`
  to `aws-lc-rs`, keeping `default-features = false` and the other features.
  Keep `reqwest` on `rustls-no-provider`, so the provider is still chosen in
  Delta's own code.
- Build each client's `ClientConfig` with the `aws-lc-rs` provider. Keep
  everything else the two clients do: the update helper trusts only the
  system CA bundle at its fixed path, read with rustls's own PEM parser; the
  release feed verifies through `rustls-platform-verifier`.
- Update the comments in `backend/Cargo.toml` and
  `backend/crates/apps/delta-update-helper/Cargo.toml` that name `ring`.
- Make sure `ring` no longer reaches the build through these crates, unless a
  dependency outside Delta's control still pulls it in; if so, say which in
  the PR description.
- If `aws-lc-sys` needs a build tool the CI images or the bundle jobs lack,
  add it where those workflows install their tools.

In the same change, take the cargo minor and patch updates that are waiting
on this: `cargo update -p rustls -p jiff -p sha2 -p plist` (rustls 0.23.48,
jiff 1.1.0, sha2 0.11.3, plist 1.10.5). No other crate should move beyond what
these require.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] `make check` passes, with no `deprecated` allowance added for the rustls provider.
- [x] `cargo deny check advisories bans sources` passes in `backend/`.
- [x] `cargo tree -i ring` in `backend/` prints nothing, or the PR description names the dependency that still needs it.

### Before merge (verified outside the check command)

- [ ] On Linux, the installed desktop bundle shows the notice for a newer release, and the update helper downloads and installs it (needs a person: the helper asks for the administrator password).
- [ ] On macOS, the desktop bundle shows the notice for a newer release (needs a person on a Mac).
