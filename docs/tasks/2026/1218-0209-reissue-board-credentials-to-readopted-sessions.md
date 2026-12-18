---
status: completed
pipeline_phase: null
plan: null
base_ref: null
perspectives: null
max_refine_rounds: 3
retries_remaining: 1
check_command: 'make check-backend-fmt check-backend-build check-backend-test check-backend-clippy check-backend-file-length'
assignee: null
branch: task/1218-0209-reissue-board-credentials-to-readopted-sessions
created_at: 2026-12-18T08:30:56Z
updated_at: 2026-12-18T08:43:04Z
---

# fix(board): give a re-adopted session its board credential back

## Overview

When Delta launches a Claude session it mints the session's board token and
writes the session's credentials file; the pane gets the file's path in
`DELTA_BOARD_CREDENTIALS` (`backend/crates/apps/delta-server/src/board_credentials.rs`).
Tokens live in memory, so at start the server removes every credentials file
an earlier run left (`BoardCredentials::prepare`).

A Claude pane survives a server restart, and the new server re-adopts it
(`delta-usecase/src/interactor/lifecycle/adopt_pane.rs`, `adopt_live_pane`,
reached from `readopt_surviving_sessions` at start and from the adoption on
a later send). Nothing issues the adopted session a credential, so its
`delta-board` fails with "the credentials file … does not exist" until the
user closes and reopens the session. Every Delta update hits this for each
open session.

This task issues the credential again when a Claude session is re-adopted.

## Specification

- When a Claude session's surviving pane is adopted (both paths that reach
  `adopt_live_pane`), issue the session's board credential through the
  existing `BoardCredentialIssuer` port, with the session's working
  directory: a fresh token, written to the same credentials file path.
- The path must be the one the pane's environment already names: the pane's
  `DELTA_BOARD_CREDENTIALS` cannot be changed after launch. It is today
  (`DataLayout::board_credentials(port, session id)`, and a pane whose
  server port changed is ended, not adopted); keep it that way and say so
  where the issue happens.
- A failure to issue does not fail the adoption: the pane is live and bound
  either way. Log it with the session id and its causes (as the neighbouring
  steps of `adopt_live_pane` do).
- Only sessions Delta gives credentials at launch get one here (Claude
  sessions; not Codex or other providers). Reuse whatever the launch path
  uses to decide that (`lifecycle/claude_command.rs`).
- The existing withdrawal (on close, removal, failed launch) still applies
  to the re-issued credential.
- Update the `BoardCredentialIssuer` doc ("every time Delta launches Claude")
  and the module docs that describe when credentials are issued.

## Acceptance criteria

### Automated (pipeline-verified)

- [x] A use-case test: re-adopting a surviving Claude session calls the
      issuer once for that session with its working directory; a re-adopted
      session of another provider does not
- [x] A use-case test: an issuer failure during re-adoption leaves the
      session adopted (bound) and is not returned as an error
- [x] Existing `board_credentials.rs` and adoption tests still pass

### Before merge (human-verified)

## Notes

- The token store replaces a session's token on `mint`, so a token left
  from the same server's earlier issue (the send-time adoption path) is not
  a concern.
