# Shared JSON shapes

## Overview

The JSON shapes shared across the API surfaces: `Session`, `Thread`,
`Message`, `ContentBlock`, and `Send`. The endpoint documentation in
this directory ([sessions.md](sessions.md), [sends.md](sends.md),
[live-channels.md](live-channels.md), [hooks.md](hooks.md)) refers to these by
name. Conventions (timestamps, id types, error bodies) are in
[README.md](README.md).

## `Session`

```json
{
  "id": "sess-1",
  "cwd": "/work/delta",
  "transcript_path": "/path/to/transcript.jsonl",
  "title": null,
  "status": "active",
  "created_at": "2026-01-01T00:00:00Z",
  "opened_at": "2026-01-01T00:00:00.000Z",
  "branch_at_launch": "main",
  "repo_root": "/work/delta",
  "repository_display_name": "x7c1/delta",
  "provider": "claude",
  "provider_session_id": null,
  "provider_thread_id": null,
  "pull_request_number": 138,
  "failure_reason": null,
  "closed_reason": null
}
```

- `status` is one of `preparing`, `spawning`, `active`, `ended`, `failed`. A
  `preparing` session was started from a repository Delta had no clone of
  (`POST /api/sends` with `repository`, see
  [sends.md](sends.md#post-apisends)): it waits for Delta to clone the
  repository into its home, no agent exists yet, and it moves to `spawning`
  once the clone is ready and its launch starts. A `failed` session is one
  whose launch ended without ever binding — it broke, it outlived its bind
  deadline, its repository could not be cloned, Delta stopped while cloning
  it, or the user closed it while it was still starting. Its row is kept, so
  the failure is something the user can open, read, retry and remove.
- `opened_at` is when the session was last opened: the moment it was
  created, or the latest time it was opened again after it was closed
  (resumed, or opened on a remembered pane that was still running). Unlike
  the other timestamps it carries milliseconds, so two sessions opened within
  one second still order the way they were opened. The live sessions of
  [`GET /api/sessions`](sessions.md#get-apisessions) are ordered by it, oldest
  first. At startup, re-adopting the agents that kept running across a restart
  of Delta leaves it as it was. A session from before the field existed has its
  `created_at` here until it is opened again.
- `failure_reason` is why a `failed` session's launch ended, when Delta could
  name a cause. It is the row's copy of the `reason` the
  [`spawn_failed`](live-channels.md#session-lifecycle) frame carried, which
  documents what each producer can name and the shape the text takes — it is
  **multi-line** when the watchdog quoted the pane into it. `null` for every
  other status, for the producers that name nothing, and for rows written
  before the field existed.
- `closed_reason` is why Delta closed the session on its own, when it did:
  `"Delta moved to a new port; resume to reconnect"` for a session whose
  Claude Code process survived a desktop app restart that could not get its
  previous port back (its hooks would have gone to whatever now holds that
  port, so Delta ended it). The closed session's notice shows it. It is
  cleared once the session is bound to a pane again, so it is `null` for every
  open session, a session the user closed, one whose agent exited, and rows
  written before the field existed.
- While a session is `preparing`, `cwd` is the path Delta's clone of its
  repository takes (`<home>/repos/<owner>/<repo>`), `repository_display_name`
  is `<owner>/<repo>`, and `branch_at_launch` and `repo_root` are `null`; the
  launch replaces them with its own snapshot (below) once the clone is ready.
- A `spawning` session started from a repository may be waiting for the user
  to confirm the agent settings its branch changes, before its agent starts
  (see [sends.md](sends.md#starting-in-a-repository)); its status stays
  `spawning` meanwhile, and what it waits for is on its session-list row
  (`agent_settings_confirmation`, see
  [sessions.md](sessions.md#get-apisessions)), not on the `Session`. A refusal
  ends it `failed`, with a `failure_reason` saying the branch's agent settings
  were refused.
- `transcript_path` is empty while the session is still `preparing` or
  `spawning`, before the first hook reports it — and stays empty on a `failed`
  row, whose launch never produced one.
- `branch_at_launch`, `repo_root` and `repository_display_name` are spawn-time
  snapshots of the launch directory's git state, all `null` when it was not
  inside a git repository. They are never updated on resume or a later
  `git checkout`. On a Claude worktree spawn `cwd` and `branch_at_launch` are
  the accept-time *plan*: `branch_at_launch` is the branch the launch will put
  that worktree on, and while the session is still `spawning`, `cwd` may name a
  directory that does not exist yet — the launch creates the worktree there,
  unless it reuses one that already holds the branch.
- `provider` is `claude` or `codex`. `provider_session_id` and
  `provider_thread_id` carry the provider's own ids when the provider (not
  Delta) mints them, and are `null` for a Claude session.
- `pull_request_number` is another spawn-time snapshot: the GitHub pull request
  the session was opened from (the new-session screen's PR tab), `null` for
  every other origin. Only the number is carried; its web URL is
  `https://github.com/<repository_display_name>/pull/<number>`, since Delta's PR
  flow is `github.com`-only and a PR-picked session's display name is that
  repository.

## `Thread`

```json
{
  "id": 1,
  "session_id": "sess-1",
  "title": "main",
  "parent_thread_id": null,
  "root_message_uuid": null,
  "locator_quote": null,
  "created_at": "2026-01-01T00:00:00Z",
  "last_activity_at": "2026-01-01T00:04:00Z"
}
```

The trunk thread has the title `main`, no parent, and no root message. Child
threads carry `parent_thread_id` and the `root_message_uuid` they branch from.
`locator_quote` is the passage a child thread was branched from: the
`locator_quote` of the branch send that opened it
([`POST /api/sends`](sends.md#post-apisends)), exactly as it was sent, read
from that send's record on every read, so a thread branched before the field
existed carries its quote too. It is `null` for the trunk, for a branch whose
send carried no quote or a blank one, and for a branch whose send record is
gone. The quote is shown above the thread's first message; it does not change
what the agent received, nor the thread's title.
`last_activity_at` is the thread's newest message timestamp, `null` while the
thread has no timestamped message; the navigator ranks a session's threads by it
to mark the most recently active one.

## `Message`

```json
{
  "uuid": "uuid-1",
  "session_id": "sess-1",
  "thread_id": 1,
  "role": "user",
  "linear_parent_uuid": null,
  "semantic_parent_uuid": null,
  "prompt_id": "prompt-1",
  "seq": 0,
  "content_text": "what is a delta?",
  "content": [{ "type": "text", "text": "what is a delta?" }],
  "created_at": "2026-01-01T00:00:00Z",
  "model": null,
  "git_branch": "main",
  "cwd": "/work/delta",
  "response_time_ms": null,
  "provider_item_id": null
}
```

- `role` is one of `user`, `assistant`, `system`, `meta` (a harness-injected
  line such as a skill body or system reminder, not a human-authored turn),
  `compact_summary` (the synthetic user line `/compact` writes, carrying the
  prior conversation's summary), or `other`.
- `linear_parent_uuid` is the transcript's model-context parent;
  `semantic_parent_uuid` is the `to:` reply edge, set only on branch messages.
- `content` is an ordered list of content blocks (see below). `content_text` is
  the flattened plain-text view of the text/thinking blocks, or `null`.
- `model` is the model that produced this message (historical, per message),
  `null` for non-assistant lines and shapes that carry no model. Distinct from
  the user's *current* model selection reported by the status line (see
  [hooks.md — `POST /hooks/status-line`](hooks.md#post-hooksstatus-line)).
- `git_branch` and `cwd` are the transcript's per-turn `gitBranch` and `cwd`,
  `null` when absent. `git_branch` can change mid-session (e.g. a `git
  checkout` between turns); `cwd` is effectively fixed for a session's
  lifetime.
- `response_time_ms` is the turn's response time, correlated from the
  transcript's `system`/`turn_duration` line, `null` when no duration was
  recorded.
- `provider_item_id` is the provider's own id for the source item (Codex's
  `item.id`), `null` for Claude and for any message not sourced from a
  provider item. The browser uses it to id-join a streaming preview to its
  final message.

## `ContentBlock`

A tagged union keyed on `type`:

```json
{ "type": "text", "text": "..." }
{ "type": "thinking", "thinking": "..." }
{ "type": "tool_use", "id": "t1", "name": "Bash", "input": { "command": "ls" } }
{ "type": "tool_result", "tool_use_id": "t1", "content": "...", "is_error": false }
```

Any unmodelled block kind is preserved as `{ "type": "other" }`.

## `Send`

```json
{
  "id": 1,
  "session_id": "sess-1",
  "thread_id": 1,
  "semantic_parent_uuid": null,
  "text": "what is a delta?",
  "locator_quote": "the main channel",
  "status": "queued",
  "matched_uuid": null,
  "created_at": "2026-01-01T00:00:00Z",
  "held_at": null
}
```

- `status` is one of `queued` (waiting for the session to go idle — or, for a
  session that is still `spawning`, to start at all), `dispatched`
  (handed to the agent, awaiting correlation), `matched`, or `cancelled`. The
  first two are the *open* statuses [`GET /api/sessions/{id}/sends`](sends.md#get-apisessionsidsends)
  reports. How a row walks that ladder depends on how the provider is driven
  (see [sends.md](sends.md) for the two dispatch paths): an adapter-backed
  session (Codex) goes `dispatched` → `matched` inside the enqueue call, so its
  rows are effectively never observed in an open status — except the ones a
  *new* session accepts while it is still starting (its first prompt and
  anything composed behind it), which are written `queued` when the send is
  accepted and stay open until the background launch has brought the provider
  thread up and dispatched them.
- `matched_uuid` carries the id the send was correlated with, once it was: the
  uuid of the transcript message it produced for a pane-backed session, the
  provider's own turn id for an adapter-backed one — so it is not always an id
  that [`GET /api/threads/{id}/messages`](sessions.md#get-apithreadsidmessages)
  returns. It is `null` while the send is still `queued` or `dispatched`, and
  stays `null` on a `matched` pane-backed row that was delivered but attributed
  to no message — no user line reached the transcript before that turn ended
  (see [sends.md](sends.md#overview)). So `null` never means "not delivered";
  `status` alone answers that.
- `held_at` marks a `queued` row as **held until the user releases it**: it
  never auto-dispatches and waits for
  [`POST /api/sends/{id}/release`](sends.md#post-apisendsidrelease) (or a
  cancel). Two paths set it, and the row looks the same either way — the boot
  reconcile, recovering a `dispatched` state a dead server process left behind,
  and the [echo deadline's park](sends.md#when-no-echo-ever-arrives), for a send
  whose keystrokes vanished twice running. `null` on the normal send path.
