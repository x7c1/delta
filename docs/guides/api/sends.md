# Sends, permissions and questions (`/api/*`)

## Overview

The REST routes that put text into a session and answer what the agent asks
back: enqueueing and managing sends, resolving a tool-permission request, and
answering or cancelling an `AskUserQuestion`. Session lifecycle routes are in
[sessions.md](sessions.md); shared JSON shapes are in [shapes.md](shapes.md);
conventions and error semantics are in [README.md](README.md).

A send moves through `queued` → `dispatched` → `matched` (or `cancelled`): it is
written to the session's correlation FIFO, handed to the agent, and finally
correlated with the message it produced. *How* it is handed over depends on the
provider's adapter:

- **Pane-backed (Claude Code)** — the text is typed into the session's tmux pane
  as keystrokes once the session is idle, and matched when its echo comes back
  through the transcript (and released by the
  [echo deadline](#when-no-echo-ever-arrives) when it never does). This is the
  path with a real `queued` stage: only one send may be outstanding per turn, so
  anything composed mid-turn waits. When Claude Code rewrites the prompt before
  recording it (a folded slash command, an `[Image #N]` prefix), the first user
  line of that turn still counts as the send's echo whatever it says: the send
  is never typed a second time, and the row is matched to that line's uuid.
  `matched_uuid` is left `null` only when no user line reaches the transcript
  before the turn ends — the row still settles `matched` at that turn's end:
  delivered, attributed to no message.
- **Adapter-backed (Codex)** — no pane, no keystrokes: the text rides a
  turn-start request on the `codex app-server` connection and is matched to the
  turn id that request returns, so the row goes `dispatched` → `matched` within
  the same call. The rows that do sit `queued` first are the ones a **new
  session** accepts while it is still starting: its first prompt, and anything
  composed after it before the launch binds. They are written when the send is
  accepted, before the provider thread exists; the first prompt reaches its
  turn-start call once the background launch has started the thread, and each
  row behind it goes out when the turn ahead of it ends (see the `201` under
  [`POST /api/sends`](#post-apisends)).

Permission and question answers are not sends — they resolve a request the agent
raised mid-turn. Permission requests form a FIFO **queue** per session (an
adapter-backed provider can leave several outstanding at once), surfaced one
dialog at a time; see
[The pending-permission queue](#the-pending-permission-queue).

## Sends

### `POST /api/sends`

Enqueue a send. The send is written to a session's correlation FIFO and
dispatched the way the session's provider is driven (see the Overview). The
session is determined by the request, not by an implicit "current" session —
the send either continues an existing session or starts a new one:

- **Existing session** — set `thread_id`. The session is derived from the thread
  (threads belong to a session). When `semantic_parent_uuid` is also set this is a
  branch send: a new unnamed child thread is created off that message and the send
  is attributed to it. If the session is closed it is resumed first.
- **New session** — set `new_session: true` and omit `thread_id`. A fresh session
  is spawned and the text is deferred as its first prompt, landing on the new
  session's `main` thread once the spawn binds.

Request (existing session):

```json
{
  "thread_id": 1,
  "text": "what is a delta?",
  "locator_quote": "the main channel",
  "semantic_parent_uuid": null
}
```

Request (new session):

```json
{
  "new_session": true,
  "text": "start a fresh conversation",
  "workdir": "/work/delta",
  "provider": "claude",
  "launch_option_ids": [1, 4],
  "worktree": { "start_point": { "kind": "head" } },
  "pull_request_number": 138
}
```

Request (new session in a repository):

```json
{
  "new_session": true,
  "text": "start a fresh conversation",
  "repository": { "owner": "x7c1", "name": "delta" }
}
```

- `thread_id` (optional) — the target thread, or the parent thread for a branch.
  Required unless `new_session` is set; mutually exclusive with it.
- `new_session` (optional, default `false`) — start a fresh session and land the
  message on its `main` thread. Cannot be combined with `thread_id` or
  `semantic_parent_uuid`.
- `text` (required) — the text to send.
- `locator_quote` (optional) — framed and injected as `additionalContext` on the
  matching turn so the model can locate the referenced text (see
  [hooks.md — `POST /hooks/user-prompt-submit`](hooks.md#post-hooksuser-prompt-submit)
  for the framing). Ignored for a `new_session` send: a brand-new session has no
  earlier passage to anchor, so the quote is dropped rather than carried onto the
  first prompt. On a branch send, the child thread it opens carries the quote
  as its own `locator_quote` (see [`Thread`](shapes.md#thread)).
- `semantic_parent_uuid` (optional) — when set, makes this a branch send (only
  valid with `thread_id`).

The remaining fields describe how to *launch* a session, so they are meaningful
only with `new_session: true` and are ignored on a thread send:

- `workdir` — the directory the fresh session starts in, or, with `worktree`,
  the repository the worktree branches off. Must be an existing directory.
  With `new_session: true` exactly one of `workdir` and `repository` is
  **required**: there is no default, a session always starts in a directory
  the user chose.
- `repository` — `{ "owner": …, "name": … }`, a GitHub repository to start the
  session in, in place of `workdir`. The session works in a worktree of
  Delta's own clone of it, `<home>/repos/<owner>/<repo>` in Delta's home, which
  Delta makes first when it is not there (see
  [Starting in a repository](#starting-in-a-repository) below). With it,
  `worktree` may be omitted and defaults to
  `{ "start_point": { "kind": "head" } }`: a branch off the clone's `HEAD`,
  its default branch. A `remote_branch` or `use_remote_branch` start point is
  accepted too. Claude Code must trust the repository first (see
  [Starting in a repository](#starting-in-a-repository)).
- `repository_trust_confirmed` (optional, default `false`) — with
  `repository`: the user confirmed trusting the repository, after
  [`POST /api/launch-trust`](#post-apilaunch-trust) reported it untrusted.
- `provider` (optional) — `"claude"` or `"codex"`. Defaults to `"claude"`.
- `launch_option_ids` (optional) — ids of registered
  [launch options](settings.md#get-apilaunch-options) to apply, in selection
  order. Omitted or empty starts the session with no extra options.
- `worktree` (optional) — start the session in a per-session git worktree of
  `workdir`. `start_point.kind` is `head` (branch off the repository's current
  `HEAD`), `remote_branch` (branch off `origin/<name>`, fetched first), or
  `use_remote_branch` (work on `<name>` itself in the worktree); the latter two
  carry `name`, the branch short name with no `origin/` prefix. An optional
  `confirmed_commit` carries the commit the user confirmed in the launch
  confirmation (see [`POST /api/launch-trust`](#post-apilaunch-trust)); a
  worktree that needs a confirmation is only pre-accepted when it is built on
  exactly that commit.
- `pull_request_number` (optional) — the GitHub pull request the session is
  being opened from. Stored as a spawn-time snapshot on the session row (see
  [shapes.md — `Session`](shapes.md#session)) and never updated afterwards.
  Omitted for a session started from anywhere but the PR tab.

Response:

- **201 Created**:

  ```json
  { "send": { /* Send */ } }
  ```

  For a `new_session` send the session row and its `main` thread are created
  eagerly, before the agent is launched, and the send is enqueued on that thread
  in the same call — so the returned `Send` already carries the real
  `id`, `session_id` and `thread_id` the session keeps once it binds, not a
  synthetic placeholder. `locator_quote` is dropped before it reaches the spawn
  (see the field note above), so it is `null` on both the response and the
  persisted row.

  The `201` is returned **before the launch**, for every provider: the session
  is *accepted*, not started. Building the git worktree (a `git fetch` plus a
  full checkout, seconds to tens of seconds on a large repository) and then
  standing the agent up — for `claude`, seeding workspace trust and launching
  the tmux pane; for `codex`, connecting to the provider (`codex app-server`
  plus its handshake) and starting its thread — all run in the background
  afterwards, so the response time no longer depends on the size of the
  repository or on how long the provider takes to come up. What stays
  synchronous is everything cheap and everything whose failure is the caller's
  to fix — validating `workdir`, the worktree gate, resolving
  `launch_option_ids` (and, for an adapter-backed provider, having its adapter
  vet them), and reading the repository's local git config — which is why those
  are still the `400`s below. The session is listed as `spawning` from
  this response until its launch binds it. A plain send arriving in that window
  is **accepted as a `queued` row** — nothing can be dispatched into a session
  with no pane and no provider thread, but the message is recorded and typed
  the moment the launch binds, so a user watching a slow checkout is not made
  to wait to compose their next message. A *branch* send is the one shape
  refused there (`session_spawning`, see the `409` below): the session has
  ingested no message to branch from.

  A failure of the background launch — a start point that does not exist on
  the remote, a `git worktree add` error, a tmux failure, a provider that will
  not connect or start a thread — therefore cannot be a response at all. It
  arrives on the live channel as a
  [`spawn_failed`](live-channels.md#session-lifecycle) event carrying the error
  text as its `reason`, and the eagerly-created row is marked `failed` with that
  same text stored on it, so the session stays listed as something the user can
  open, read, retry and remove. Its `send` rows stay open against it, so every
  message the launch never delivered — the first prompt included — is still
  readable from `GET /api/sessions/{id}/sends`. Nothing is re-sent server-side.
  The preparation is also given up on if it has not finished within 10 minutes — a
  `git fetch` hanging on an unreachable remote or a credential prompt has no
  timeout of its own — and that gives the same `spawn_failed`, so a stuck
  session never sits `spawning` indefinitely. That deadline is overridable with
  `DELTA_LAUNCH_PREP_DEADLINE_MS` (milliseconds), the way the echo watchdog's is
  with `DELTA_ECHO_DEADLINE_MS`.

  One more failure belongs to this window. The launch directory is decided when
  the send is accepted (it is what the session row records as its `cwd`), and
  for a `use_remote_branch` start point that decision is "reuse the worktree
  already holding the branch, else create one" — so starting a second session on
  the same branch while the first is still checking it out can plan a path the
  build then never creates, because it finds the first session's worktree
  instead. Git forbids one branch in two worktrees, so there is nothing to
  build at the planned path and nothing to re-point the persisted `cwd` at: the
  launch fails with a `spawn_failed` whose `reason` names the branch and both
  paths. Retrying the send re-decides against the worktree that now exists and
  starts there.

  A Claude worktree launch can also stop here before the agent starts: when
  the built worktree needs the user's confirmation (its repository is not yet
  trusted, or its branch changes agent configuration — see
  [security.md](../security.md#the-claude-code-trust-seeding-trade-off)) and the
  send carried no `confirmed_commit` for the commit it is actually on, Claude
  Code's trust is not pre-accepted and the launch fails with a `spawn_failed`
  whose `reason` says the commit was not confirmed. Starting the session again
  runs the check and shows the confirmation for what is there now.

  For `provider: "codex"` the first prompt sits in the session's send list as
  `queued` until the provider thread exists, then dispatches: unlike a Claude
  spawn — where the prompt rides on the launch command line, so launching *is*
  delivering it — there is nothing to hand it to until `thread/start` has
  answered.

- **400** — the target is ambiguous or contradictory (a JSON body): neither
  `thread_id` nor `new_session` given, both given, or `new_session` combined with
  a branch (`semantic_parent_uuid`). Also a `new_session` send with neither a
  `workdir` nor a `repository`, or with both (refused before any row is written
  or anything launches; the message says which), a `repository` whose owner or
  name is not a GitHub name (ASCII letters, digits, `.`, `_` and `-`, not
  beginning with `-`, and not `.`, `..` or `.git`; a leading `.`, as in an
  organization's `.github`, is accepted), a `workdir` that does not
  exist or is not a directory, a `worktree` requested for a directory that is
  not a git repository, a non-positive `pull_request_number` (pull
  requests are numbered from 1), and a launch-option selection that is refused
  (body `code: "launch_option_rejected"`): on every provider, two selected rows
  of one choice group (the same single-valued option, such as two Claude
  `--model` rows — see
  [settings.md](settings.md#launch-options)); and on Codex, an option the
  adapter refuses — it names a field Delta sets itself, or two selected
  `config` rows disagree about one setting inside the object they merge into.
  The message names the offending rows, key or key paths. A malformed body or a missing required
  field such as `text` is rejected earlier as one of the framework-level
  `400`/`415`/`422` cases in [README.md](README.md).

  The `launch_option_rejected` case is answered **before the session row is
  written**, even when it is the provider's adapter — not Delta — that decides
  it: rendering the selections is a pure function of the request, so the accept
  phase asks the adapter about them without connecting. No session is created
  and torn down again.
- **404** — no thread (or branch parent thread) with the given `thread_id`.
- **409** (body `code: "repository_has_no_default_branch"`) — a `repository`
  send for a repository with no commit, so no default branch to cut a worktree
  from. Nothing is created and nothing is cloned. Of a clone already in Delta's
  home, git answers; of one that is not, GitHub does, through `gh`. A `gh` that
  cannot answer (no network, no such repository) does not refuse the send: the
  clone then fails for the same reason and the session reports it.
- **409** — a `repository` send whose clone path in Delta's home is taken by
  something that is not a git repository. Nothing is created.
- **409** (body `code: "repository_needs_trust"`) — a `repository` send for a
  Claude session whose repository Claude Code does not trust yet, without
  `repository_trust_confirmed`. Nothing is created and nothing is cloned; ask
  the user ([`POST /api/launch-trust`](#post-apilaunch-trust) with the
  `repository`) and send again with the confirmation.
- **409** — the target's session is closed and cannot be resumed because its
  transcript is gone (body `code: "resume_unavailable"`). No send is enqueued and
  the session stays closed.
- **409** (body `code: "worktree_unrecoverable"`) — the target's session is
  closed, its working directory is gone, and it cannot be rebuilt as a
  worktree (see
  [`POST /api/sessions/{id}/open`](sessions.md#post-apisessionsidopen)). No
  send is enqueued and the session stays closed.
- **409** (body `code: "session_hooks_unreachable"`) — the target session is
  open on a pane re-adopted after a restart whose agent can no longer deliver
  hooks to this server (the session row's `hooks_unreachable`, see
  [sessions.md](sessions.md)). Typing into it would reach the agent, but with
  no prompt echo the [echo deadline](#when-no-echo-ever-arrives) would press
  `Escape` and type the prompt again, interrupting the running turn and
  submitting it twice. Nothing is typed and no send is enqueued. A send to a
  *closed* session whose remembered pane turns out to be such a pane is
  refused the same way, after the pane has been adopted (the session is then
  listed open, with the flag). Close the session and send again: that resumes
  it with current settings.
- **409** (body `code: "session_spawning"`) — a **branch** send
  (`semantic_parent_uuid`) whose target session is still starting: it is listed
  from the moment its first send was accepted, but its launch has not bound yet,
  so it has ingested no message to branch from. This covers the whole starting
  window, for either provider — a `preparing` session's wait for its clone,
  the background launch and, for `claude`, the wait for the launched agent's
  first hook on top of it. No send is enqueued;
  the same request succeeds once the launch has bound the session (it is then
  `active`, announced as `session_registered`).

  A **plain** send to a starting session is not refused: it is accepted as a
  `queued` row (`201`) and dispatched when the launch binds — at the end of the
  turn the first prompt opens, for either provider, or immediately at the bind
  when no such turn starts (the spawn carried no first prompt, or that prompt
  was cancelled before the launch bound).

#### Starting in a repository

A `new_session` send with `repository` starts the session in a worktree of
Delta's own clone of that repository, in Delta's home
(`<home>/repos/<owner>/<repo>`; owner and repository directories already
there are matched whatever their case, as GitHub names are).

Trust is decided differently for Delta's own clones than for a `workdir`,
since the user never works in such a clone and its `HEAD` says nothing about
what they trust (the rule is in
[security.md](../security.md#the-claude-code-trust-seeding-trade-off)):

- **The repository is asked about before the clone.** For a Claude session,
  a repository Claude Code does not trust is refused (`409
  repository_needs_trust`, above) unless the send carries
  `repository_trust_confirmed`; with it, Delta records the trust in
  `~/.claude.json` for the path the clone takes, before cloning, as it records
  a confirmed repository root for a `workdir`. Trusting the repository covers
  whatever reaches its default branch: a worktree off `HEAD` or off the
  default branch's name launches without asking, whatever the clone's `HEAD`
  holds. Removing the clone forgets that trust, so cloning it again asks
  again.
- **Another branch is asked about only when it changes agent configuration
  of its own.** For a `remote_branch` or `use_remote_branch` start point, once
  the worktree is built, its agent configuration (`.claude/`, `.mcp.json`,
  `CLAUDE.md`) is compared with the branch's merge base with the default
  branch. Nothing changed: the session launches. Something changed: the
  session stays `spawning` with no agent, and reports the branch, the commit
  and the diff on its live channel
  ([`agent_settings_confirmation_required`](live-channels.md#session-lifecycle))
  and on its session-list row (`agent_settings_confirmation`, see
  [`GET /api/sessions`](sessions.md#get-apisessions)). It waits, with no
  deadline, for
  [`POST /api/sessions/{id}/agent-settings/confirm`](#post-apisessionsidagent-settingsconfirm),
  which launches it, or
  [`POST /api/sessions/{id}/agent-settings/refuse`](#post-apisessionsidagent-settingsrefuse),
  which fails it. Closing it meanwhile cancels its launch, as for any session
  still starting.

What happens next depends on whether the clone is there:

- **The clone is there** — the send is exactly a `workdir` send whose
  `workdir` is the clone, with the `worktree` given (or the default `head`
  one): the session is listed `spawning`, its worktree is built off the clone
  in the background, and everything above applies unchanged, except that the
  trust rule for Delta's clones (above) replaces the launch-trust rule.
- **The clone is not there** — the session row and its `main` thread are
  created at once and the `201` carries the `Send` as for any new-session send,
  but the session is listed **`preparing`** (see
  [shapes.md — `Session`](shapes.md#session)): it waits for Delta to clone the
  repository and has no agent yet. The clone runs in the background (`gh repo
  clone`, assembled in a hidden sibling directory and renamed into place, so
  the clone path never holds half a clone); a second session started from the
  same repository meanwhile waits for the same clone rather than starting
  another. Its progress reaches each waiting session on the live channel as
  [`preparation_progress`](live-channels.md#session-lifecycle). The first send
  is recorded `queued`, not carried on the launch's command line, and every
  plain send made while the session prepares is accepted the same way, in
  order.

  Once the clone is in place the session's launch starts as it would for a
  `workdir` send in a worktree of the clone: the session reads `spawning`
  (announced as
  [`preparation_finished`](live-channels.md#session-lifecycle)), the
  worktree is cut off the clone, the trust rule for Delta's clones applies
  (above), and the queued sends are delivered from the first once the agent
  binds.

  The session ends `failed`, with a
  [`spawn_failed`](live-channels.md#session-lifecycle) and the reason stored on
  the row, and keeps every send it holds, when the clone fails (no network,
  no permission, no such repository, no disk space: the reason names the
  repository and carries `gh`'s message) or the launch is refused once the
  clone is ready. Closing it while it waits
  ([`POST /api/sessions/{id}/close`](sessions.md#post-apisessionsidclose))
  ends it the same way, as a cancelled launch; removing it
  ([`DELETE /api/sessions/{id}`](sessions.md#delete-apisessionsid)) takes it
  off the list. Either way, when no other session waits for the same clone,
  the clone is stopped and its hidden directory removed; otherwise it goes on
  for the others.

  A session found `preparing` when the server starts — the clone it waited for
  died with the previous process — is marked `failed` before the server
  accepts a request, with a reason saying its preparation was interrupted, and
  keeps its sends. Nothing resumes a clone on its own: starting the session
  again (the failed session's Retry sends the same request, then each send
  the failed session still holds behind the first, in order, as plain sends to
  the new session) clones again and launches as above.

### `POST /api/launch-trust`

Ask whether a new Claude worktree session needs the user's confirmation before
Claude Code's workspace trust is pre-accepted for its worktree. The
new-session flow calls it just before `POST /api/sends` whenever the send will
carry a `worktree` or a `repository`. The rule it applies is in
[security.md](../security.md#the-claude-code-trust-seeding-trade-off).

Request:

```json
{
  "workdir": "/work/delta",
  "start_point": { "kind": "use_remote_branch", "name": "feature" },
  "provider": "claude"
}
```

Request (a session to start in a repository):

```json
{
  "repository": { "owner": "x7c1", "name": "delta" },
  "start_point": { "kind": "head" }
}
```

- `workdir` — the directory the user selected; it must exist and be inside a
  git repository.
- `repository` — in place of `workdir`, the repository a `repository` send
  will start from, exactly as the send's. Exactly one of the two is required.
- `start_point` (required) — exactly as the send's `worktree.start_point`.
- `provider` (optional, default `"claude"`) — a provider that does not run
  Claude Code in a pane never needs a confirmation.

Nothing is created: no worktree, no session, no change to `~/.claude.json`. For
a `workdir` with a `remote_branch` or `use_remote_branch` start point the
branch is fetched first, as the launch would.

For a `repository`, nothing is fetched or cloned, and only the repository is
asked about (see [Starting in a repository](#starting-in-a-repository)):
untrusted, the answer is `needs_confirmation` and `repository_untrusted` with
`commit` `null` and no `agent_config_changes` (there is nothing local to
diff), and the send then carries `repository_trust_confirmed`; trusted,
nothing needs confirming, whatever the start point. What a branch other than
the default changes in agent configuration is asked after the clone, by the
session itself.

Response:

- **200 OK**:

  ```json
  {
    "needs_confirmation": true,
    "repository_untrusted": false,
    "commit": "4f1c2e…",
    "agent_config_changes": [
      {
        "path": ".claude/settings.json",
        "diff": "diff --git a/.claude/settings.json b/.claude/settings.json\n…",
        "diff_truncated": false
      }
    ]
  }
  ```

  - `needs_confirmation` — `true` when the repository is untrusted or any agent
    configuration changes.
  - `repository_untrusted` — the repository root is not trusted in Claude Code.
  - `commit` — the commit the worktree will be on; send it back as
    `worktree.confirmed_commit` once the user accepts. `null` when the launch
    pre-accepts nothing (a reused worktree outside the worktree base or one
    already trusted, or a non-Claude provider).
  - `agent_config_changes` — every changed agent-configuration path, with
    git's unified diff against the repository's `HEAD`. A diff longer than
    64 KiB is cut, and paths past the first 50 are listed without one; both
    are flagged `diff_truncated`.
- **400** — neither or both of `workdir` and `repository` given, `workdir`
  does not exist or is not a git repository, a `repository` whose owner or
  name is not a GitHub name, or the branch name is malformed.
- **409** — a `repository` whose clone path in Delta's home is taken by
  something that is not a git repository.
- **500** — a git failure (the fetch, say).

### `POST /api/sessions/{id}/agent-settings/confirm`

Confirm the agent settings a session started in a repository waits on (see
[Starting in a repository](#starting-in-a-repository)), and go on with its
launch: Claude Code's trust is pre-accepted for its worktree, on exactly the
commit confirmed, and the agent starts as for any launch, binding and
delivering the session's sends.

Request:

```json
{ "commit": "4f1c2e…" }
```

- `commit` (required) — the commit the session showed
  (`agent_settings_confirmation.commit`).

Response:

- **204 No Content** — the launch goes on; its outcome arrives as usual
  (`spawn_pane_ready`, `session_registered`, or a `spawn_failed`).
- **404** — no such session.
- **409** (body `code: "agent_settings_not_awaited"`) — the session waits for
  no confirmation (it never did, or it was already confirmed, refused or
  closed), or waits for one of another commit. Refetch the session list for
  what it waits for now.

### `POST /api/sessions/{id}/agent-settings/refuse`

Refuse the agent settings a session started in a repository waits on: the
session ends `failed`, its reason saying the branch's agent settings were
refused, and keeps every send it holds, as any launch that never bound does.
The `spawn_failed` (not `cancelled`) is broadcast.

Response:

- **204 No Content**.
- **404** — no such session.
- **409** (body `code: "agent_settings_not_awaited"`) — the session waits for
  no confirmation.

### `GET /api/sessions/{id}/sends`

Return the session's open (non-terminal) sends — status `queued` or
`dispatched` — oldest first, plus the session's queryable live state. This is
the source of truth for the browser's send strip, and the one refetch a client
uses to rebuild everything the WebSocket may have missed while it was
disconnected: events fired during the gap are never replayed.

- **200**:

  ```json
  {
    "sends": [ /* Send, ... */ ],
    "turn": { "state": "in_flight", "send_id": 7, "thread_id": 2 },
    "permission": {
      "request_id": 3,
      "tool_name": "Bash",
      "tool_input": "{\"command\":\"ls\"}"
    },
    "permission_count": 1,
    "question": {
      "request_id": 5,
      "thread_id": 3,
      "tool_input": "{\"questions\":[{\"header\":\"Pick\"}]}"
    },
    "running_subagents": [
      {
        "thread_id": 2,
        "tool_use_id": "toolu_01",
        "subagent_type": "general-purpose",
        "description": "Probe the codebase",
        "background": false
      }
    ]
  }
  ```

  - `turn.state` is `idle`, `awaiting_echo` (pane-backed only: a send was typed
    into the pane and its echo has not arrived), or `in_flight` — an
    adapter-backed session goes straight to `in_flight`, its turn-start request
    needing no echo. `send_id` names the send driving the turn — `null` while
    idle and for a turn started by input typed directly into the pane — and
    `thread_id` the thread it runs on (`null` while idle). Only an echo match
    names a send, so an adapter-backed session leaves `send_id` `null` on every
    turn: correlate its running indicator by `thread_id`.
  - `permission` is the **head** of the session's pending tool-permission queue
    — the dialog to show — or `null` when nothing is pending. Answer it with
    [`POST /api/permissions/{id}/decision`](#post-apipermissionsiddecision).
    `tool_input` is the tool's input serialized as JSON *text*. It also carries
    the optional `file_change` detail and `grant_root` the
    [`permission_requested`](live-channels.md#permissions-and-questions) event
    carries, with the same shapes and the same absent-means-unknown rule, so a
    client that missed the event rebuilds the identical dialog from this
    refetch.
  - `permission_count` is how many permission requests are pending in total,
    the head included (`0` when `permission` is `null`). It exceeds 1 when a
    provider raises several approvals at once — an adapter-backed provider runs
    tool calls in parallel, so one turn can leave N requests outstanding. The
    queue is FIFO and surfaces one dialog at a time: see
    [the queue semantics](#the-pending-permission-queue).
  - `question` is the `AskUserQuestion` currently presenting its options, or
    `null`. `tool_input` is the raw `{"questions":[…]}` payload as JSON text.
  - `running_subagents` lists the subagents still running, oldest first; empty
    when none is. Both launch kinds appear: the model's `Agent`/`Task` calls,
    and the forked skill a slash command runs in the background (whose
    `tool_use_id` is the synthetic `forked-skill:<agentId>` — see
    [`subagent_started`](live-channels.md#streaming-and-subagents)).
    `background` is `true` for a `run_in_background` launch and for every forked
    skill, either of which can outlive the turn that started it. A background
    subagent can also outlive the server: when a Claude pane that survived a
    restart is re-adopted, every background subagent it launched that has not
    completed is listed again, with the same fields it had before the restart.
    One launched by a server version that did not yet keep those fields comes
    back with `subagent_type` and `description` as `null` when the server
    cannot recover them.

  A `queued` send may carry `held_at` (see `Send` in
  [shapes.md](shapes.md#send)): the row is **held in the queue until the user
  releases it** and never auto-dispatches, so the browser offers explicit Send
  ([`POST /api/sends/{id}/release`](#post-apisendsidrelease)) and Cancel actions
  on it instead of the waiting label. Two paths set the marker, and the row
  looks the same either way: the boot reconcile (recovering a dead server
  process's `dispatched` row) and the
  [echo deadline's park](#when-no-echo-ever-arrives).

  A row the boot reconcile held may have been submitted after all, by a
  Claude pane that outlived the restart. When that pane is re-adopted and its
  transcript catch-up shows a user line with the send's exact (trimmed) text,
  stamped no earlier than the send row, the row is settled as delivered
  (`matched`, attributed to that line) and leaves this list. Each line settles
  at most one send, oldest first; anything less certain stays held.

- **404** — no session with that id, so a removed session is distinguishable
  from "nothing pending". A launch that failed is not one: its row is kept, and
  this endpoint is where its screen reads the text it never delivered.

### `POST /api/sends/{id}/cancel`

Abandon a send before its text reaches the transcript.

A send composed while a turn is in flight stays `queued` until the session goes
idle; cancelling drops it before that dispatch. A `dispatched` send the turn
machine is still awaiting (its echo never arrived — typically the user pressed
`Escape` in the TUI, discarding the composer buffer with no signal Delta can
observe) is cancelled by injecting a single `Escape` into the pane and dropping
the row; any send queued behind it then promotes through the normal idle flush. A
`dispatched` row the turn machine holds no claim on is cancelled as a pure state
transition — no keystroke is injected.

The row flips to `cancelled` in every success case and leaves the open-send list.
No event is broadcast: the browser refetches
[`GET /api/sessions/{id}/sends`](#get-apisessionsidsends) to clear the chip.

- **204 No Content** — the send is cancelled.
- **409** (body `code: "send_not_cancellable"`) — the send no longer exists, is
  already terminal (matched or cancelled), or is `dispatched` with its echo
  already arrived, so the turn carries it in flight and interrupting the turn is
  the right control instead:
  [`POST /api/sessions/{id}/stop-turn`](sessions.md#post-apisessionsidstop-turn)
  for a pane-backed session,
  [`POST /api/sessions/{id}/interrupt`](sessions.md#post-apisessionsidinterrupt)
  for an adapter-backed one (the route is a well-defined no-op on pane-backed
  sessions).

### `POST /api/sends/{id}/release`

Send a *held* row: one that came back to `queued` with `held_at` set,
whether the boot-time reconcile recovered it from a `dispatched` state a dead
server process left behind or the
[echo deadline parked it](#when-no-echo-ever-arrives). Such a row never
auto-dispatches — the message may be days old, or its keystrokes may be
disappearing into whatever swallowed them twice — so re-submitting it silently
is deliberately not done. The user decides.

The release first ensures the owning session is open (resuming it when closed —
the normal state right after the restart that created a restored row), then
clears the `held_at` marker with a guarded update (so a race against a cancel
is a clean conflict) and runs the session's ordinary queued dispatch. If the
session was already open and idle the row types immediately and `send_dispatched`
is broadcast; if the release resumed the session the row is typed by the
resume-settle flush; otherwise (mid-turn) it waits as an ordinary queued send.

The sibling Cancel action is
[`POST /api/sends/{id}/cancel`](#post-apisendsidcancel) — a held row's status is
still `queued`, so the guarded queued cancel already covers it.

- **204 No Content** — the row was released.
- **409** (body `code: "send_not_releasable"`) — the send is unknown, was never
  held, is already released, or has since been cancelled.
- **409** (body `code: "resume_unavailable"`) — the session had to be resumed and
  its transcript is gone. The marker is untouched, so the release can be retried.
- **409** (body `code: "worktree_unrecoverable"`) — the session had to be
  resumed and its vanished working directory cannot be rebuilt. The marker is
  untouched.
- **409** (body `code: "session_hooks_unreachable"`) — the session is open on a
  pane whose agent can no longer deliver hooks (see the same code under
  [`POST /api/sends`](#post-apisends)). Nothing is typed and the marker is
  untouched; close the session, then release again.

### When no echo ever arrives

A pane-backed send is confirmed by its echo: the `UserPromptSubmit` hook coming
back for it, whatever text it reports. Sometimes nothing comes back at all —
Claude Code's TUI raises a dialog between turns and swallows the pasted text
whole, answering itself with the trailing Enter, or someone presses `Escape` in
the attached pane before the prompt submits. There is no signal to react to in
any of those cases:
no user message, no hook, no turn boundary. Left alone, the row would stay
`dispatched` forever behind a permanent "in progress", with everything composed
after it stuck `queued`.

So silence is bounded. A send that has been awaiting its echo for longer than
**60 seconds** is given up on by a background watchdog:

1. **First deadline — one retry.** The turn is released to `idle` and the send
   returns to `queued`, then re-types immediately: a single `Escape` into the
   pane first (dismissing a lingering dialog and discarding any half-landed
   composer draft), then the same text. If whatever swallowed the keystrokes has
   gone, the echo arrives and the send completes normally — the user sees only a
   delayed answer.
2. **Second deadline — parked.** A retry that is swallowed too spends the send's
   retry budget. The row goes back to `queued` with `held_at` set — the same
   held state the boot reconcile produces — so it stays in the open-send list
   with explicit Send ([`POST /api/sends/{id}/release`](#post-apisendsidrelease))
   and Cancel actions, and no automatic trigger ever re-types it. Anything queued
   behind it dispatches on the spot, past the held row. `send_parked`
   ([live-channels.md](live-channels.md)) goes out alongside, so the browser can
   say *why* the row is waiting; the message itself is server state now, and
   survives a reload or a session switch.

The deadline is deliberately far longer than the echo loop ever legitimately
takes, so a slow-but-healthy send is never disturbed; a send re-typed by the
auto-`/compact` recovery restarts the clock and spends no budget. It is
overridable with `DELTA_ECHO_DEADLINE_MS` (milliseconds), which the fake
end-to-end suite uses to exercise the retry-then-park path in seconds.
Adapter-backed (Codex) sessions are unaffected: their sends are matched inside
the turn-start call and never wait for an echo.

A **slash-command** send ends by a different route. A command Claude Code
handles client-side (`/cost`, `/clear`, a project command, a name it does not
recognise) fires **no `UserPromptSubmit` and no `Stop`** — the TUI answers it
itself. Up to Claude Code 2.1.285 it did write a line: the command's own name
line (one of a caveat / command-name / stdout group), or an `Unknown command: …`
notice. The transcript ingest consumes the outstanding send with that line
positionally — whatever command name the line ended up recording — so the row
goes `matched` and the degenerate turn it stood for ends there. That path is
still in place for transcripts that carry such lines (older versions, resumed
sessions).

Unlike an ordinary echo, that fold is guarded by kind: a command line
consumes the outstanding send only when that send is *itself* a slash command.
A plain send is consumed by its `UserPromptSubmit` the moment it submits, so a
command line arriving while one is outstanding means something else was typed
into the pane — Delta leaves the plain send waiting for its own echo (and,
failing that, for the echo deadline).

From Claude Code 2.1.286 a local command such as `/cost`, `/model` or `/exit`
writes **nothing** to the transcript, so silence is the only signal left. A
slash-command send therefore has its own, much shorter echo deadline —
**10 seconds**, overridable with `DELTA_SLASH_COMMAND_ECHO_DEADLINE_MS` — and
reaching it means the command ran: the row settles as `matched` (no uuid), the
turn goes `idle`, a single `Escape` goes into the pane, and only then does the
next queued send dispatch. There is no re-type (which would run the command
twice) and no park. A slash command that is really a prompt (a skill or a
custom command) echoes `UserPromptSubmit` within seconds, well inside that
window, and runs as an ordinary turn with no `Escape`; if its echo ever
arrived after the deadline, the session would track it as a prompt typed into
the pane, so the browser would show the user's own command in an
`external_input` notice. Whether a local command's turn ends by its transcript
line or by this deadline, the browser learns of it from `turn_interrupted`
([live-channels.md](live-channels.md)), because no `Stop` fires to produce a
`turn_completed`.

The `Escape` is there because the deadline cannot tell a command that finished
from one that still holds the TUI. Some local commands do not print and exit:
`/cost` opens the usage panel and `/model` the model picker, and either dialog
would swallow the next send's keystrokes — the picker would even take its Enter
as a model selection. One `Escape` dismisses such a dialog before the next send
is typed, and is harmless on an idle prompt. If pressing it fails, the failure is
logged and the session is released anyway. A TUI that is busy in a way `Escape`
does not clear can still swallow the next send's keystrokes; that send recovers
through the retry-then-park path above, like any other swallowed send.

`/compact` is not held to this deadline. It usually works for longer than 10
seconds, an `Escape` would cancel it, and — unlike the other local commands — it
records its outcome in the transcript, whether it finished, was cancelled or had
too little to compact. That record settles the send and releases the queue. If
none arrives within 10 minutes, the send is treated like any other slash command
above.

## Permissions

### The pending-permission queue

A session's outstanding permission requests form a FIFO queue, and the surfaces
above report it as **head plus depth**: `permission` is the request to show,
`permission_count` how many are pending in total.

- **Several can be pending at once.** A pane-backed provider (Claude) blocks its
  CLI inside the permission hook, so its queue never holds more than one entry.
  An adapter-backed one (Codex) runs tool calls in parallel: a single turn can
  emit N approval requests in the same instant, and all N are recorded and
  answerable.
- **Arrival never displaces the head.** A request that arrives while others are
  pending queues *behind* them, so the dialog a user is looking at is never
  swapped out from under them. Every request is broadcast as its own
  `permission_requested` ([live-channels.md](live-channels.md)), so a client that
  follows events can rebuild the same order.
- **Decisions are keyed by row id, not by queue position.**
  [`POST /api/permissions/{id}/decision`](#post-apipermissionsiddecision) answers
  any pending request, head or not. Resolving a non-head request removes only
  that entry and leaves the visible dialog alone.
- **Answering the head promotes the next.** The resolution broadcasts
  `permission_resolved` for the answered request and, when the queue is still
  non-empty, re-broadcasts `permission_requested` for the newly promoted head —
  so a client that only follows events always has a dialog on screen while
  requests are pending, with no refetch.
- **A refetch is always enough to keep answering.** The head and the depth are
  queryable state, so a client that missed every event rebuilds the dialog *and*
  its "N approvals pending" indication from one
  [`GET /api/sessions/{id}/sends`](#get-apisessionsidsends). Only the head's id
  is reported, though — the queued requests' ids come from their
  `permission_requested` events alone. So a client that missed those answers the
  queue front to back, one promoted head at a time, which drains it either way.
- **The queue cannot outlive its turn.** When a stop or an interrupt returns the
  turn to idle the whole queue is dropped and Delta only drops its mirror: the
  provider has settled or abandoned those requests by then. A close ends the
  turn too, but it settles the queue *first* — see the next bullet — so nothing
  is dropped silently there.
- **A session whose agent stops driving it settles the whole queue.** An
  adapter-backed provider's process can go away mid-turn (a killed
  `codex app-server`), and closing a session ends the agent that was asking —
  whether a person pressed Close or the sweep
  [found the pane gone](sessions.md#closed-on-its-own-when-the-pane-is-gone).
  Either way the pending requests can never be answered: no decision can be
  written to an agent that is not there. So the queue is settled in one pass:
  one `permission_resolved` per request (so a live client's dialog clears with
  no refetch, and no promoted head is raised), and each row is recorded
  **denied** with a reason — "the agent session ended before this request could
  be answered" for a death, "the session was closed before this request could be
  answered" for a close. The tool never ran, no row is left pending, and the
  audit trail still distinguishes either from a user's Deny. A death's pass also
  settles the turn (`turn_interrupted`) and closes the session
  (`session_closed`); recovery is the next send, which resumes it. A decision
  that arrives for one of those requests is a `409` (see below).

### `POST /api/permissions/{id}/decision`

Answer a pending tool-permission request from the browser. `{id}` is the
`request_id` reported by the `permission_requested` event or by the `permission`
field of [`GET /api/sessions/{id}/sends`](#get-apisessionsidsends). Any pending
request can be answered, whether or not it is the queue head (see
[the queue semantics](#the-pending-permission-queue)).

For a pane-backed session, resolving the row wakes the blocked
[`POST /hooks/permission-request`](hooks.md#post-hookspermission-request) call,
which carries the decision back to the agent — so the tool proceeds (or is
denied) without anyone touching the TUI prompt. An adapter-backed one has no
hook to wake: its decision goes back over the provider connection instead.

Request:

```json
{ "decision": "allow" }
```

`decision` is `allow`, `allow_for_session`, or `deny`.

`allow_for_session` permits this request **and** comparable ones for the rest of
the provider's session, so a turn that raises a dozen approvals in a row need not
be clicked through one by one. It is accepted only by a provider whose
`has_allow_for_session` capability is `true` (see
[settings.md — `GET /api/providers`](settings.md#get-apiproviders)) — the scope
is a grant the provider holds inside its own session, and Delta neither records
nor replays it. On Delta's side the request row records only that the tool call
was permitted, exactly as for a plain `allow`.

- **204 No Content** — the decision was recorded and handed to the agent. When
  the answered request was the queue head and others are still pending, the next
  one is raised as a fresh `permission_requested`.
- **400** (body `code: "permission_decision_unsupported"`) — the request is still
  pending, but this session's provider has no meaning for the decision value
  sent: `allow_for_session` against a provider whose `has_allow_for_session` is
  `false`. Deliberately refused rather than downgraded to a plain `allow`, which
  would keep prompting a user who asked to stop being prompted with nothing said
  about why. **Nothing is mutated**: no decision reaches the agent, the row stays
  `pending`, and the same request is still answerable with `allow` or `deny` —
  so the browser drops just the control that produced the error and leaves the
  rest of the card usable.
- **409** (body `code: "permission_not_pending"`) — the request is no longer
  awaiting a browser decision: it was already decided, its hook wait timed out
  (or the hook request was dropped mid-wait) and the interactive TUI prompt owns
  it now, or its session stopped being
  driven by an agent — closed by hand, closed because its pane went away, or an
  adapter-backed agent process that died — in which case the settle has already
  resolved every pending request (see
  [the queue semantics](#the-pending-permission-queue)). A retry of a decision
  that already failed downstream (the **500** a dying agent connection can
  produce) answers the same 409: the server's claim on the request is taken
  before the decision is routed and is not restored, so the failed attempt
  already spent it. The **400** above is the sole exception — that verdict is
  reached before the decision is routed anywhere, so the claim is handed back
  and a retry with `allow` or `deny` still succeeds. On this **409** the browser
  replaces the decision buttons with guidance chosen by the provider's
  `has_terminal` capability (see
  [settings.md — `GET /api/providers`](settings.md#get-apiproviders)): a session
  that has a terminal is pointed at the prompt waiting there, while a
  terminal-less one — where the question survives nowhere the user can reach —
  is told it can no longer be answered, and offered only Dismiss. A closed
  session gets neither, whatever its provider: closing it settled the request
  and took any terminal with it, so the card says the session was closed and
  offers only Dismiss.

## Questions

An `AskUserQuestion` tool call presents its options in the session's TUI. A CLI
hook cannot return the user's pick, so both routes below work by injecting the
exact keystrokes into the session's live pane. Neither broadcasts an event: the
eventual `tool_result` resolves the question's request row through the normal
transcript sync, which clears the card over the same `permission_resolved` path a
terminal-answered question takes.

### `POST /api/sessions/{id}/questions/{request_id}/answer`

Answer the pending question. `{request_id}` is the row id carried by the
`question_asked` event and by the `question` field of
[`GET /api/sessions/{id}/sends`](#get-apisessionsidsends).

Request:

```json
{ "selections": [[0], [2, 1]] }
```

`selections[q]` lists the 0-based option indices chosen for question `q`, in
question order — exactly one index for a single-select question, one or more for
a multi-select one.

- **204 No Content** — the keystrokes were injected.
- **400** — the selection could not be turned into a key sequence (out of range,
  or an unsupported combination).
- **409** (body `code: "question_not_pending"`) — the question is no longer
  pending: already answered (a repeated answer is refused once the first one's
  keys were sent), its turn ended, or the session has no live pane. The
  browser falls back to answering in the terminal, unless the session is closed:
  then the card says the session was closed and offers only Dismiss. The 409
  also makes the browser refetch the session list, so a tab that missed the
  session's close (a live socket gone silently half-open) learns of it and
  switches to that copy.
- **409** (body `code: "question_blocked_by_permission"`) — a permission request
  is pending in the same session. Its dialog is drawn over the question in the
  terminal, so keys sent now would answer the dialog instead; nothing is sent.
  The question is still pending, and the same answer succeeds once the
  permission is answered.

### `POST /api/sessions/{id}/questions/cancel`

Cancel the pending question by injecting a single `Escape` into the session's
pane, which cancels the whole call; the TUI then writes an `is_error`
`tool_result`.

Unlike an answer, a cancel carries no selection — the only datum is which
question to cancel — so the `request_id` rides in the body rather than the path.

Request:

```json
{ "request_id": 5 }
```

- **204 No Content** — the `Escape` was injected.
- **409** (body `code: "question_not_pending"`) — the question is no longer
  pending: already answered or cancelled, its turn ended, or the session has no
  live pane.
- **409** (body `code: "question_blocked_by_permission"`) — a permission request
  is pending in the same session, so the `Escape` would dismiss its dialog
  instead; nothing is sent.
